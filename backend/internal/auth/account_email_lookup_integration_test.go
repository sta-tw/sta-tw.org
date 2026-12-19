//go:build integration

package auth

import (
	"context"
	"errors"
	"testing"

	"sta-backend/internal/dbtest"
)

func TestLookupAccountByEmailHashesFindsAnyStatus(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()

	store, err := NewPostgresStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	accountID := dbtest.InsertAccount(t, ctx, pool, "lookup-target")
	if _, err := pool.Exec(ctx, `UPDATE accounts SET account_status = 'suspended' WHERE id = $1`, accountID); err != nil {
		t.Fatal(err)
	}

	existing, err := store.LookupAccountByEmailHashes(ctx, [][]byte{[]byte("other"), []byte("lookup-" + accountID.String())})
	if err != nil {
		t.Fatal(err)
	}
	if existing.ID != accountID || existing.Username != "lookup-target" || existing.AccountStatus != "suspended" {
		t.Fatalf("unexpected account: %+v", existing)
	}

	// The self-service lookup still ignores accounts that are not active.
	if _, err := store.LookupAccountIDByEmailHashes(ctx, [][]byte{[]byte("lookup-" + accountID.String())}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("active-only lookup returned %v, want ErrNotFound", err)
	}
	if _, err := store.LookupAccountByEmailHashes(ctx, [][]byte{[]byte("missing")}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing lookup returned %v, want ErrNotFound", err)
	}
}
