//go:build integration

package notifications

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/google/uuid"

	"sta-backend/internal/auth"
	"sta-backend/internal/dbtest"
)

func TestActivationBounceAlertEnqueuedOnce(t *testing.T) {
	ctx := context.Background()
	pool := dbtest.Pool(t)
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	seal := func(value string) []byte {
		t.Helper()
		sealed, err := cipher.Seal(value)
		if err != nil {
			t.Fatal(err)
		}
		return sealed
	}
	repo, err := NewPostgresRepository(pool, cipher)
	if err != nil {
		t.Fatal(err)
	}

	personal, school := "personal@example.test", "school@example.test"
	accountID, mailID := uuid.New(), uuid.New()
	_, err = pool.Exec(ctx, `
		INSERT INTO accounts (id, username, email_ciphertext, email_lookup_hash, school_email_ciphertext, password_hash)
		VALUES ($1, 'bounce_test', $2, $3, $4, 'test')
	`, accountID, seal(personal), []byte("test"), seal(school))
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(ctx, `
		INSERT INTO email_outbox (id, account_id, dedup_key, recipient_ciphertext, payload_ciphertext, status)
		VALUES ($1, $2, 'test-activation', $3, $4, 'sent')
	`, mailID, accountID, seal(school), seal("test"))
	if err != nil {
		t.Fatal(err)
	}
	log := fmt.Sprintf(`postfix/smtpd[100]: AAA111: client=sta-backend-notification-worker-2.sta-backend_default[172.18.0.19]
postfix/cleanup[101]: AAA111: message-id=<sta-activation-%s@mail.sta-tw.org>
postfix/smtp[102]: AAA111: to=<other@example.test>, relay=none, dsn=5.4.4, status=bounced
postfix/smtp[102]: AAA111: to=<%s>, relay=none, dsn=5.4.4, status=bounced
`, mailID, school)
	for range 2 {
		if err := repo.EnqueueActivationBounceAlerts(ctx, strings.NewReader(log), "admin@example.test"); err != nil {
			t.Fatal(err)
		}
	}
	tasks, err := repo.ClaimEmailOutbox(ctx, 10)
	if err != nil || len(tasks) != 1 {
		t.Fatalf("got %d alerts, error %v", len(tasks), err)
	}
	recipient, err := cipher.Open(tasks[0].RecipientCiphertext)
	if err != nil || recipient != "admin@example.test" {
		t.Fatalf("got unexpected alert destination, error %v", err)
	}
	payload, err := cipher.Open(tasks[0].PayloadCiphertext)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"bounce_test", personal, school, "5.4.4"} {
		if !strings.Contains(payload, want) {
			t.Fatalf("missing %q in alert", want)
		}
	}
}
