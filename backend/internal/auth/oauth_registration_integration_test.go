//go:build integration

package auth

import (
	"context"
	"testing"
	"time"

	"sta-backend/internal/dbtest"
)

func TestOAuthRegistrationTransaction(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	store, err := NewPostgresStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name             string
		verified         bool
		status, identity string
		outbox           int
	}{{"role", true, "active", "student", 0}, {"email", false, "pending_verification", "temporary", 1}} {
		t.Run(test.name, func(t *testing.T) {
			d := oauthAccountData{Provider: "discord", SubjectHashes: [][]byte{[]byte("subject-" + test.name)}, Username: "oauth-" + test.name, EmailCiphertext: []byte("contact-cipher"), EmailHash: []byte("contact-" + test.name), SchoolCiphertext: []byte("school-cipher"), SchoolHash: []byte("school-" + test.name), PasswordHash: "hash", RoleVerified: test.verified, ChallengeHash: []byte("challenge-" + test.name), Payload: []byte("payload"), Expires: time.Now().Add(time.Hour), NonceHash: []byte("nonce-" + test.name), RegistrationExpires: time.Now().Add(time.Hour)}
			account, err := store.CreateOAuthAccount(ctx, d)
			if err != nil {
				t.Fatal(err)
			}
			if account.AccountStatus != test.status || account.IdentityStatus != test.identity || account.EmailVerified {
				t.Fatalf("unexpected account: %+v", account)
			}
			var identities, outbox, challenges, verifications int
			for query, dest := range map[string]*int{`SELECT count(*) FROM oauth_identities WHERE account_id=$1`: &identities, `SELECT count(*) FROM email_outbox WHERE account_id=$1`: &outbox, `SELECT count(*) FROM password_reset_challenges WHERE account_id=$1`: &challenges, `SELECT count(*) FROM oauth_registration_verifications WHERE account_id=$1`: &verifications} {
				if err := pool.QueryRow(ctx, query, account.ID).Scan(dest); err != nil {
					t.Fatal(err)
				}
			}
			wantChallenge, wantVerification := 1, 0
			if test.verified {
				wantChallenge, wantVerification = 0, 1
			}
			if identities != 1 || outbox != test.outbox || challenges != wantChallenge || verifications != wantVerification {
				t.Fatalf("identities=%d outbox=%d challenges=%d verifications=%d", identities, outbox, challenges, verifications)
			}
			d.Username += "-replay"
			d.EmailHash = []byte("replay-email-" + test.name)
			d.SchoolHash = []byte("replay-school-" + test.name)
			d.SubjectHashes = [][]byte{[]byte("replay-subject-" + test.name)}
			if _, err := store.CreateOAuthAccount(ctx, d); err == nil {
				t.Fatal("nonce replay accepted")
			}
			var count int
			if err := pool.QueryRow(ctx, `SELECT count(*) FROM accounts WHERE username=$1`, d.Username).Scan(&count); err != nil || count != 0 {
				t.Fatalf("replay created account: %d, %v", count, err)
			}
		})
	}
}
