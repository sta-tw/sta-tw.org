//go:build integration

package contentviews

import (
	"context"
	"fmt"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"sta-backend/internal/auth"
	"sta-backend/internal/dbtest"
	"sta-backend/internal/notifications"
)

func viewCount(t *testing.T, pool *pgxpool.Pool, targetID uuid.UUID) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM content_views WHERE target_id = $1`, targetID).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestRecordDeduplicatesAndMergesIPIntoAccount(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	recorder := NewRecorder(pool, nil)
	owner := dbtest.InsertAccount(t, ctx, pool, "")
	viewer := dbtest.InsertAccount(t, ctx, pool, "")
	other := dbtest.InsertAccount(t, ctx, pool, "")
	target := uuid.New()
	ipA, ipB := []byte("ip-a"), []byte("ip-b")

	// Anonymous from IP A counts once.
	for i := 0; i < 2; i++ {
		result, err := recorder.Record(ctx, TargetExperience, target, owner, nil, ipA)
		if err != nil || result.Counted != (i == 0) {
			t.Fatalf("anonymous #%d = %+v, %v", i, result, err)
		}
	}
	// The same IP signing in claims the anonymous row: no increment.
	result, err := recorder.Record(ctx, TargetExperience, target, owner, &viewer, ipA)
	if err != nil || result.Counted {
		t.Fatalf("claim = %+v, %v", result, err)
	}
	var claimed *uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT viewer_account_id FROM content_views WHERE target_id = $1 AND viewer_ip_hash = $2`, target, ipA).Scan(&claimed); err != nil || claimed == nil || *claimed != viewer {
		t.Fatalf("claimed row account = %v, %v", claimed, err)
	}
	// The same account from another IP is not counted again.
	if result, err := recorder.Record(ctx, TargetExperience, target, owner, &viewer, ipB); err != nil || result.Counted {
		t.Fatalf("same account other IP = %+v, %v", result, err)
	}
	// Anonymous again from IP A: an IP row exists, not counted.
	if result, err := recorder.Record(ctx, TargetExperience, target, owner, nil, ipA); err != nil || result.Counted {
		t.Fatalf("anonymous after claim = %+v, %v", result, err)
	}
	// Another account on the shared IP is a new viewer.
	if result, err := recorder.Record(ctx, TargetExperience, target, owner, &other, ipA); err != nil || !result.Counted || result.Total != 2 {
		t.Fatalf("other account = %+v, %v", result, err)
	}
	// The owner never counts.
	if result, err := recorder.Record(ctx, TargetExperience, target, owner, &owner, []byte("ip-owner")); err != nil || result.Counted {
		t.Fatalf("owner = %+v, %v", result, err)
	}
	// Same target id under the other type is independent.
	if result, err := recorder.Record(ctx, TargetPortfolio, target, owner, nil, ipA); err != nil || !result.Counted {
		t.Fatalf("other type = %+v, %v", result, err)
	}
	if n := viewCount(t, pool, target); n != 3 {
		t.Fatalf("rows = %d", n)
	}
}

func TestRecordNotifiesAuthorAtThreshold(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	notifier, err := notifications.NewPostgresRepository(pool, cipher)
	if err != nil {
		t.Fatal(err)
	}
	recorder := NewRecorder(pool, notifier)
	owner := dbtest.InsertAccount(t, ctx, pool, "")
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, kinds) VALUES ($1, '{"portfolio_views":true}')`, owner); err != nil {
		t.Fatal(err)
	}
	var portfolioID uuid.UUID
	if err := pool.QueryRow(ctx, `
		INSERT INTO portfolios (account_id, academic_year, school_name, program_name, visibility, review_status)
		VALUES ($1, 116, '測試大學', '測試學系', 'public', 'approved') RETURNING id`, owner).Scan(&portfolioID); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 98; i++ {
		if _, err := pool.Exec(ctx, `INSERT INTO content_views (target_type, target_id, viewer_ip_hash) VALUES ('portfolio', $1, $2)`, portfolioID, []byte(fmt.Sprintf("seed-%d", i))); err != nil {
			t.Fatal(err)
		}
	}
	if result, err := recorder.Record(ctx, TargetPortfolio, portfolioID, owner, nil, []byte("v99")); err != nil || result.Total != 99 {
		t.Fatalf("99th = %+v, %v", result, err)
	}
	var notified int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM notifications WHERE account_id = $1`, owner).Scan(&notified)
	if notified != 0 {
		t.Fatalf("notified before threshold: %d", notified)
	}
	if result, err := recorder.Record(ctx, TargetPortfolio, portfolioID, owner, nil, []byte("v100")); err != nil || result.Total != 100 {
		t.Fatalf("100th = %+v, %v", result, err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM notifications WHERE account_id = $1 AND kind = 'portfolio_views' AND dedup_key = $2`, owner, "portfolio_views:"+portfolioID.String()+":100").Scan(&notified); err != nil || notified != 1 {
		t.Fatalf("threshold notifications = %d, %v", notified, err)
	}
}
