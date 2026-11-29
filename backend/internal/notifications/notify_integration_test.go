//go:build integration

package notifications

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"sta-backend/internal/auth"
	"sta-backend/internal/dbtest"
	"sta-backend/internal/pagination"
)

func newNotifyRepo(t *testing.T, pool *pgxpool.Pool) (*PostgresRepository, *auth.FieldCipher) {
	t.Helper()
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	repo, err := NewPostgresRepository(pool, cipher)
	if err != nil {
		t.Fatal(err)
	}
	repo.ConfigureDelivery("https://sta.test", true)
	return repo, cipher
}

func countRows(t *testing.T, pool *pgxpool.Pool, sql string, args ...any) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), sql, args...).Scan(&n); err != nil {
		t.Fatalf("count %q: %v", sql, err)
	}
	return n
}

func TestNotifyFollowsPreferences(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, cipher := newNotifyRepo(t, pool)
	account := dbtest.InsertAccount(t, ctx, pool, "")

	// Default-off kind: nothing is written.
	delivered, err := repo.Notify(ctx, account, KindVerificationOpen, "verification_open:117", "t", "b", "")
	if err != nil || delivered {
		t.Fatalf("default-off Notify = %v, %v", delivered, err)
	}
	if n := countRows(t, pool, `SELECT count(*) FROM notifications WHERE account_id = $1`, account); n != 0 {
		t.Fatalf("notifications = %d", n)
	}
	// Default-on kind without a preferences row: in-app + email, no Discord.
	for i := 0; i < 2; i++ {
		delivered, err = repo.Notify(ctx, account, KindForumReplies, "forum_replies:p1", "有人留言", "內容", "/forum/?thread=1")
		if err != nil || !delivered {
			t.Fatalf("default-on Notify = %v, %v", delivered, err)
		}
	}
	if n := countRows(t, pool, `SELECT count(*) FROM notifications WHERE account_id = $1`, account); n != 1 {
		t.Fatalf("deduplicated notifications = %d", n)
	}
	if n := countRows(t, pool, `SELECT count(*) FROM email_outbox WHERE account_id = $1`, account); n != 1 {
		t.Fatalf("email rows = %d", n)
	}
	if n := countRows(t, pool, `SELECT count(*) FROM discord_dm_outbox WHERE account_id = $1`, account); n != 0 {
		t.Fatalf("discord rows without link = %d", n)
	}
	items, _, err := repo.List(ctx, account, 10, pagination.Cursor{})
	if err != nil || len(items) != 1 || items[0].Link != "/forum/?thread=1" || items[0].Title != "有人留言" {
		t.Fatalf("List = %+v, %v", items, err)
	}

	// Discord on and linked, email off, kind explicitly enabled.
	linkCiphertext, _ := cipher.Seal("123456789012345678")
	if _, err := pool.Exec(ctx, `INSERT INTO account_discord_links (account_id, discord_user_id_ciphertext, discord_user_id_hash) VALUES ($1, $2, $3)`, account, linkCiphertext, []byte("hash-"+account.String())); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, email_enabled, discord_enabled, kinds) VALUES ($1, FALSE, TRUE, '{"portfolio_likes":true,"forum_replies":false}')`, account); err != nil {
		t.Fatal(err)
	}
	if delivered, err := repo.Notify(ctx, account, KindForumReplies, "forum_replies:p2", "t", "b", ""); err != nil || delivered {
		t.Fatalf("disabled kind Notify = %v, %v", delivered, err)
	}
	if delivered, err := repo.Notify(ctx, account, KindPortfolioLikes, "portfolio_likes:x:y", "按讚", "有人按讚", "/account/portfolio/"); err != nil || !delivered {
		t.Fatalf("enabled kind Notify = %v, %v", delivered, err)
	}
	if n := countRows(t, pool, `SELECT count(*) FROM email_outbox WHERE account_id = $1`, account); n != 1 {
		t.Fatalf("email disabled but rows = %d", n)
	}
	var payloadCiphertext []byte
	if err := pool.QueryRow(ctx, `SELECT payload_ciphertext FROM discord_dm_outbox WHERE account_id = $1 AND dedup_key = 'portfolio_likes:x:y'`, account).Scan(&payloadCiphertext); err != nil {
		t.Fatalf("discord row: %v", err)
	}
	plain, err := cipher.Open(payloadCiphertext)
	if err != nil || !strings.Contains(plain, "https://sta.test/account/portfolio/") {
		t.Fatalf("discord payload = %q, %v", plain, err)
	}

	// Inactive recipients are skipped.
	if _, err := pool.Exec(ctx, `UPDATE accounts SET account_status = 'suspended' WHERE id = $1`, account); err != nil {
		t.Fatal(err)
	}
	if delivered, err := repo.Notify(ctx, account, KindPortfolioLikes, "portfolio_likes:x:z", "t", "b", ""); err != nil || delivered {
		t.Fatalf("inactive Notify = %v, %v", delivered, err)
	}
	if _, err := repo.Notify(ctx, account, "system", "k", "t", "b", ""); err == nil {
		t.Fatal("non-preference kind must be rejected")
	}
}

func TestDiscordDMOutboxDelivery(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, cipher := newNotifyRepo(t, pool)
	account := dbtest.InsertAccount(t, ctx, pool, "")
	linkCiphertext, _ := cipher.Seal("123456789012345678")
	if _, err := pool.Exec(ctx, `INSERT INTO account_discord_links (account_id, discord_user_id_ciphertext, discord_user_id_hash) VALUES ($1, $2, $3)`, account, linkCiphertext, []byte("h")); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, discord_enabled) VALUES ($1, TRUE)`, account); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"forum_replies:ok", "forum_replies:forbidden", "forum_replies:limited"} {
		if _, err := repo.Notify(ctx, account, KindForumReplies, key, "t", key, ""); err != nil {
			t.Fatal(err)
		}
	}
	var mu sync.Mutex
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/users/@me/channels" {
			_, _ = w.Write([]byte(`{"id":"42"}`))
			return
		}
		var body struct {
			Content string `json:"content"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		mu.Lock()
		defer mu.Unlock()
		switch {
		case strings.Contains(body.Content, "forbidden"):
			w.WriteHeader(http.StatusForbidden)
		case strings.Contains(body.Content, "limited"):
			w.WriteHeader(http.StatusTooManyRequests)
		default:
			_, _ = w.Write([]byte(`{}`))
		}
	}))
	defer server.Close()
	sender, _ := NewHTTPDiscordDMSender("token")
	sender.WithBaseURL(server.URL)
	worker := &DiscordDMWorker{Store: repo, Sender: sender, Cipher: cipher}
	if err := worker.ProcessOnce(ctx); err != nil {
		t.Fatal(err)
	}
	status := func(key string) (string, int) {
		var s string
		var attempts int
		if err := pool.QueryRow(ctx, `SELECT status, attempts FROM discord_dm_outbox WHERE dedup_key = $1`, key).Scan(&s, &attempts); err != nil {
			t.Fatal(err)
		}
		return s, attempts
	}
	if s, _ := status("forum_replies:ok"); s != "sent" {
		t.Fatalf("ok status = %s", s)
	}
	if s, _ := status("forum_replies:forbidden"); s != "failed" {
		t.Fatalf("403 status = %s", s)
	}
	if s, a := status("forum_replies:limited"); s != "pending" || a != 1 {
		t.Fatalf("429 status = %s/%d", s, a)
	}
	// Retries stop after max_attempts (5).
	for i := 0; i < 6; i++ {
		if _, err := pool.Exec(ctx, `UPDATE discord_dm_outbox SET next_attempt_at = CURRENT_TIMESTAMP - INTERVAL '1 second' WHERE status = 'pending'`); err != nil {
			t.Fatal(err)
		}
		_ = worker.ProcessOnce(ctx)
	}
	if s, a := status("forum_replies:limited"); s != "abandoned" || a != 5 {
		t.Fatalf("exhausted status = %s/%d", s, a)
	}
}

func insertScheduledProgram(t *testing.T, pool *pgxpool.Pool, year int, programCode string, events [][3]string) (string, string) {
	t.Helper()
	ctx := context.Background()
	school := dbtest.AnySchoolCode(t, ctx, pool)
	dbtest.InsertPublishedProgram(t, ctx, pool, year, school, programCode)
	for i, event := range events {
		var end any
		if event[2] != "" {
			end = event[2]
		}
		if _, err := pool.Exec(ctx, `
			INSERT INTO program_timeline_events (academic_year, school_code, program_code, event_name, start_date, end_date, sort_order)
			VALUES ($1, $2, $3, $4, $5::date, $6::date, $7)
		`, year, school, programCode, event[0], event[1], end, i+1); err != nil {
			t.Fatal(err)
		}
	}
	return school, programCode
}

func TestSchedulerSavedProgramScheduleRunsOncePerDay(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, _ := newNotifyRepo(t, pool)
	// 2026-11-30 00:30 in Taipei.
	now := time.Date(2026, 11, 29, 16, 30, 0, 0, time.UTC)
	school, program := insertScheduledProgram(t, pool, 116, "901", [][3]string{
		{"網路報名", "2026-11-30", "2026-12-10"},
		{"繳交資料報名", "2026-11-20", "2026-12-03"},
		{"榜單公告", "2026-11-30", ""},
		{"現場報名", "2026-12-01", "2026-12-04"},
	})
	optedIn := dbtest.InsertAccount(t, ctx, pool, "")
	defaulted := dbtest.InsertAccount(t, ctx, pool, "")
	for _, account := range []uuid.UUID{optedIn, defaulted} {
		if _, err := pool.Exec(ctx, `INSERT INTO saved_programs (account_id, academic_year, school_code, program_code) VALUES ($1, 116, $2, $3)`, account, school, program); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, kinds) VALUES ($1, '{"saved_program_schedule":true}')`, optedIn); err != nil {
		t.Fatal(err)
	}

	// Two replicas racing: exactly one runs the daily job.
	schedulers := []*Scheduler{
		{Pool: pool, Notifier: repo, Now: func() time.Time { return now }},
		{Pool: pool, Notifier: repo, Now: func() time.Time { return now }},
	}
	var wg sync.WaitGroup
	results := make([]ScheduleResult, len(schedulers))
	for i, scheduler := range schedulers {
		wg.Add(1)
		go func(i int, scheduler *Scheduler) {
			defer wg.Done()
			result, err := scheduler.RunOnce(ctx)
			if err != nil {
				t.Errorf("RunOnce: %v", err)
			}
			results[i] = result
		}(i, scheduler)
	}
	wg.Wait()
	ran := 0
	for _, result := range results {
		if result.DailyRan {
			ran++
			if result.SavedProgramNotified != 2 {
				t.Fatalf("notified = %d, want 2", result.SavedProgramNotified)
			}
		}
	}
	if ran != 1 {
		t.Fatalf("daily job ran %d times, want 1 (results %+v)", ran, results)
	}
	again, err := schedulers[0].RunOnce(ctx)
	if err != nil || again.DailyRan {
		t.Fatalf("second pass = %+v, %v", again, err)
	}
	identifier := "116-" + school + "-" + program
	keys := []string{
		"saved_program_schedule:" + identifier + ":1:open:2026-11-30",
		"saved_program_schedule:" + identifier + ":2:closing:2026-12-03",
	}
	for _, key := range keys {
		if n := countRows(t, pool, `SELECT count(*) FROM notifications WHERE account_id = $1 AND dedup_key = $2`, optedIn, key); n != 1 {
			t.Fatalf("%s rows = %d", key, n)
		}
	}
	if n := countRows(t, pool, `SELECT count(*) FROM notifications WHERE account_id = $1`, optedIn); n != 2 {
		t.Fatalf("opted-in notifications = %d", n)
	}
	if n := countRows(t, pool, `SELECT count(*) FROM notifications WHERE account_id = $1`, defaulted); n != 0 {
		t.Fatalf("default-off account got %d notifications", n)
	}
	if n := countRows(t, pool, `SELECT count(*) FROM notification_schedule_runs WHERE job_name = 'saved_program_schedule' AND run_date = '2026-11-30'`); n != 1 {
		t.Fatalf("run records = %d", n)
	}
}

func TestSchedulerDispatchesVerificationOpenOnce(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, _ := newNotifyRepo(t, pool)
	optedIn := dbtest.InsertAccount(t, ctx, pool, "")
	defaulted := dbtest.InsertAccount(t, ctx, pool, "")
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, kinds) VALUES ($1, '{"verification_open":true}')`, optedIn); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO app_settings (key, value) VALUES ('verification_open_announced_year', '117'), ('verification_open_dispatched_year', '116')
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`); err != nil {
		t.Fatal(err)
	}
	scheduler := &Scheduler{Pool: pool, Notifier: repo}
	result, err := scheduler.RunOnce(ctx)
	if err != nil || result.VerificationYear != 117 || result.VerificationRecipients != 1 {
		t.Fatalf("first pass = %+v, %v", result, err)
	}
	result, err = scheduler.RunOnce(ctx)
	if err != nil || result.VerificationYear != 0 {
		t.Fatalf("second pass = %+v, %v", result, err)
	}
	if n := countRows(t, pool, `SELECT count(*) FROM notifications WHERE account_id = $1 AND dedup_key = 'verification_open:117'`, optedIn); n != 1 {
		t.Fatalf("opted-in rows = %d", n)
	}
	if n := countRows(t, pool, `SELECT count(*) FROM notifications WHERE account_id = $1`, defaulted); n != 0 {
		t.Fatalf("default-off rows = %d", n)
	}
}
