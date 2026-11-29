//go:build integration

package portfolios

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	"sta-backend/internal/auth"
	"sta-backend/internal/contentviews"
	"sta-backend/internal/dbtest"
	"sta-backend/internal/notifications"
	"sta-backend/internal/storage"
)

func TestPortfolioLikeNotificationAndViews(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	store, err := auth.NewPostgresStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	cipher, _ := auth.NewFieldCipher(make([]byte, 32))
	lookupKey := make([]byte, 32)
	lookupKey[1] = 3
	authService, err := auth.NewService(store, cipher, lookupKey, time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	blobStore, err := storage.NewMinioStore("127.0.0.1:1", "access", "secret", "bucket", false)
	if err != nil {
		t.Fatal(err)
	}
	handler, err := NewHandler(authService, repo, blobStore, nil)
	if err != nil {
		t.Fatal(err)
	}
	notifier, err := notifications.NewPostgresRepository(pool, cipher)
	if err != nil {
		t.Fatal(err)
	}
	handler.ConfigureNotifier(notifier)
	handler.ConfigureViews(contentviews.NewRecorder(pool, notifier))
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)

	owner := dbtest.InsertAccount(t, ctx, pool, "")
	liker := dbtest.InsertAccount(t, ctx, pool, "")
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, kinds) VALUES ($1, '{"portfolio_likes":true}')`, owner); err != nil {
		t.Fatal(err)
	}
	insertPortfolio := func(visibility, status string) uuid.UUID {
		var id uuid.UUID
		if err := pool.QueryRow(ctx, `
			INSERT INTO portfolios (account_id, academic_year, school_name, program_name, visibility, review_status)
			VALUES ($1, 116, '測試大學', '測試學系', $2, $3) RETURNING id`, owner, visibility, status).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	public := insertPortfolio("public", "approved")
	exchange := insertPortfolio("exchange", "approved")
	draft := insertPortfolio("private", "draft")

	token := func(account uuid.UUID) string {
		value := "session-" + uuid.NewString()
		if _, err := store.CreateSession(ctx, account, auth.HashOpaqueToken(value), auth.HashOpaqueToken("csrf"), time.Now().Add(time.Hour), nil, nil); err != nil {
			t.Fatal(err)
		}
		return value
	}
	likerToken, ownerToken := token(liker), token(owner)
	do := func(method, path, bearer, ip string) int {
		request := httptest.NewRequest(method, path, nil)
		request.RemoteAddr = ip + ":1"
		if bearer != "" {
			request.Header.Set("Authorization", "Bearer "+bearer)
		}
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, request)
		return recorder.Code
	}

	// Like twice, unlike, like again: one notification.
	for _, method := range []string{http.MethodPut, http.MethodPut, http.MethodDelete, http.MethodPut} {
		if code := do(method, "/api/v1/portfolios/"+public.String()+"/like", likerToken, "192.0.2.1"); code != http.StatusNoContent {
			t.Fatalf("%s like = %d", method, code)
		}
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM notifications WHERE account_id = $1 AND dedup_key = $2`, owner, "portfolio_likes:"+public.String()+":"+liker.String()).Scan(&n); err != nil || n != 1 {
		t.Fatalf("like notifications = %d, %v", n, err)
	}

	// Views: anonymous public counts; anonymous exchange and drafts are 404;
	// the owner answers 204 without counting.
	if code := do(http.MethodPost, "/api/v1/portfolios/"+public.String()+"/views", "", "192.0.2.10"); code != http.StatusNoContent {
		t.Fatalf("public anonymous view = %d", code)
	}
	if code := do(http.MethodPost, "/api/v1/portfolios/"+exchange.String()+"/views", "", "192.0.2.10"); code != http.StatusNotFound {
		t.Fatalf("exchange anonymous view = %d", code)
	}
	if code := do(http.MethodPost, "/api/v1/portfolios/"+draft.String()+"/views", "", "192.0.2.10"); code != http.StatusNotFound {
		t.Fatalf("draft view = %d", code)
	}
	if code := do(http.MethodPost, "/api/v1/portfolios/"+draft.String()+"/views", ownerToken, "192.0.2.11"); code != http.StatusNoContent {
		t.Fatalf("owner draft view = %d", code)
	}
	if code := do(http.MethodPost, "/api/v1/portfolios/"+public.String()+"/views", likerToken, "192.0.2.10"); code != http.StatusNoContent {
		t.Fatalf("signed-in view = %d", code)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM content_views WHERE target_type = 'portfolio'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("portfolio view rows = %d, %v (anonymous row claimed by the account)", n, err)
	}
	var claimed *uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT viewer_account_id FROM content_views WHERE target_id = $1`, public).Scan(&claimed); err != nil || claimed == nil || *claimed != liker {
		t.Fatalf("claimed = %v, %v", claimed, err)
	}
}
