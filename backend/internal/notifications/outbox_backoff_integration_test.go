//go:build integration

package notifications

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"sta-backend/internal/auth"
	"sta-backend/internal/dbtest"
)

// Verifies migration 000027: a failing email_outbox row backs off with a
// graduated delay and becomes terminal ('abandoned') once attempt_count
// reaches max_attempts, instead of retrying forever.
func TestMarkEmailFailedAbandonsAfterMaxAttempts(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()

	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	repo, err := NewPostgresRepository(pool, cipher)
	if err != nil {
		t.Fatal(err)
	}

	id := uuid.New()
	if _, err := pool.Exec(ctx, `
		INSERT INTO email_outbox (id, dedup_key, recipient_ciphertext, payload_ciphertext, status, attempt_count, max_attempts)
		VALUES ($1, $2, $3, $4, 'pending', 0, 3)
	`, id, "backoff-"+id.String(), []byte("recipient"), []byte("payload")); err != nil {
		t.Fatal(err)
	}

	// A due email is marked processing before it is returned.
	exhaustedID := uuid.New()
	if _, err := pool.Exec(ctx, `
		INSERT INTO email_outbox
		    (id, dedup_key, recipient_ciphertext, payload_ciphertext, status, attempt_count, max_attempts, updated_at)
		VALUES ($1, $2, $3, $4, 'processing', 3, 3, CURRENT_TIMESTAMP - INTERVAL '6 minutes')
	`, exhaustedID, "exhausted-"+exhaustedID.String(), []byte("recipient"), []byte("payload")); err != nil {
		t.Fatal(err)
	}
	tasks, err := repo.ClaimEmailOutbox(ctx, 10)
	if err != nil || len(tasks) != 1 || tasks[0].ID != id {
		t.Fatalf("claim due email returned %d tasks, error %v", len(tasks), err)
	}
	var exhaustedStatus string
	var exhaustedAttempts int
	if err := pool.QueryRow(ctx, `
		SELECT status, attempt_count FROM email_outbox WHERE id = $1
	`, exhaustedID).Scan(&exhaustedStatus, &exhaustedAttempts); err != nil {
		t.Fatal(err)
	}
	if exhaustedStatus != "abandoned" || exhaustedAttempts != 3 {
		t.Fatalf("exhausted email has status %q and %d attempts", exhaustedStatus, exhaustedAttempts)
	}
	tasks, err = repo.ClaimEmailOutbox(ctx, 10)
	if err != nil || len(tasks) != 0 {
		t.Fatalf("second claim returned %d tasks, error %v", len(tasks), err)
	}

	// attempt_count (1) < max_attempts (3): stays retryable, backed off.
	if err := repo.MarkEmailFailed(ctx, id, 1, "smtp temporary failure"); err != nil {
		t.Fatal(err)
	}
	var status string
	var backoffSeconds float64
	if err := pool.QueryRow(ctx, `
		SELECT status, EXTRACT(EPOCH FROM (available_at - CURRENT_TIMESTAMP)) FROM email_outbox WHERE id=$1
	`, id).Scan(&status, &backoffSeconds); err != nil {
		t.Fatal(err)
	}
	if status != "failed" {
		t.Fatalf("status after attempt 1 = %q, want failed", status)
	}
	if backoffSeconds < 20 {
		t.Fatalf("backoff after attempt 1 = %.0fs, want >= ~30s", backoffSeconds)
	}

	// Bump to attempt_count == max_attempts and fail again: now terminal.
	if _, err := pool.Exec(ctx, `UPDATE email_outbox SET attempt_count = max_attempts, status = 'processing' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	if err := repo.MarkEmailSent(ctx, id, 1); err != nil {
		t.Fatal(err)
	}
	if err := repo.MarkEmailFailed(ctx, id, 3, "smtp still failing"); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT status FROM email_outbox WHERE id=$1`, id).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "abandoned" {
		t.Fatalf("status after max attempts = %q, want abandoned", status)
	}
}

func TestClaimInquiryNotificationsHonorsRetryLimit(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	repo, err := NewPostgresRepository(pool, cipher)
	if err != nil {
		t.Fatal(err)
	}
	owner := dbtest.InsertStudent(t, ctx, pool)
	school := dbtest.AnySchoolCode(t, ctx, pool)
	dbtest.InsertPublishedProgram(t, ctx, pool, 114, school, "801")
	appID, dueID, exhaustedID := uuid.New(), uuid.New(), uuid.New()
	if _, err := pool.Exec(ctx, `
		INSERT INTO applications (id, account_id, academic_year, school_code, program_code, status, locked_at)
		VALUES ($1, $2, 114, $3, '801', 'confirmed', CURRENT_TIMESTAMP)
	`, appID, owner, school); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO willingness_inquiries
		    (id, application_id, inquiry_round, notification_status, notification_attempt_count, notification_max_attempts, updated_at)
		VALUES ($1, $3, 'result_released', 'pending', 0, 2, CURRENT_TIMESTAMP),
		       ($2, $3, 'acceptance_deadline', 'processing', 2, 2, CURRENT_TIMESTAMP - INTERVAL '6 minutes')
	`, dueID, exhaustedID, appID); err != nil {
		t.Fatal(err)
	}
	tasks, err := repo.ClaimInquiryNotifications(ctx, 10)
	if err != nil || len(tasks) != 1 || tasks[0].ID != dueID || tasks[0].AccountID != owner || tasks[0].Attempt != 1 {
		t.Fatalf("claim returned %+v, error %v", tasks, err)
	}
	var count int
	if err := pool.QueryRow(ctx, `
		SELECT count(*) FROM willingness_inquiries
		WHERE (id = $1 AND notification_status = 'processing' AND notification_attempt_count = 1)
		   OR (id = $2 AND notification_status = 'abandoned' AND notification_attempt_count = 2)
	`, dueID, exhaustedID).Scan(&count); err != nil || count != 2 {
		t.Fatalf("expected both notification states to be updated, got %d, %v", count, err)
	}
	if err := repo.MarkInquiryNotificationFailed(ctx, dueID, 0, "stale result"); err != nil {
		t.Fatal(err)
	}
	if err := repo.MarkInquiryNotificationEnqueued(ctx, dueID, tasks[0].Attempt); err != nil {
		t.Fatal(err)
	}
	if err := repo.MarkInquiryNotificationFailed(ctx, dueID, tasks[0].Attempt, "duplicate result"); err != nil {
		t.Fatal(err)
	}
	var status string
	if err := pool.QueryRow(ctx, "SELECT notification_status FROM willingness_inquiries WHERE id = $1", dueID).Scan(&status); err != nil || status != "enqueued" {
		t.Fatalf("notification status = %q, %v; want enqueued", status, err)
	}
}
