//go:build integration

package auth

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"sta-backend/internal/dbtest"
)

func TestApplyDiscordRoleVerification(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	store, err := NewPostgresStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		INSERT INTO app_settings (key, value) VALUES ('admissions_display_latest_year', '116')
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`); err != nil {
		t.Fatal(err)
	}
	identity := func(id uuid.UUID) (string, bool, *string) {
		var status string
		var verified bool
		var identityType *string
		if err := pool.QueryRow(ctx, `SELECT identity_status, school_identity_verified, identity_type FROM accounts WHERE id = $1`, id).Scan(&status, &verified, &identityType); err != nil {
			t.Fatal(err)
		}
		return status, verified, identityType
	}
	role := func(year int) discordAcademicRole {
		return discordAcademicRole{RoleID: "r" + uuid.NewString()[:4], RoleName: map[int]string{115: "115 特選生", 116: "116 特選生"}[year], AcademicYear: year}
	}

	current := dbtest.InsertAccount(t, ctx, pool, "")
	if err := store.ApplyDiscordRoleVerification(ctx, current, discordRoleVerificationCheck{Source: "oauth_bind", LookupStatus: "matched", Roles: []discordAcademicRole{role(115), role(116)}}); err != nil {
		t.Fatal(err)
	}
	if status, verified, kind := identity(current); status != "student" || !verified || kind == nil || *kind != "student" {
		t.Fatalf("current-year identity = %s %v %v", status, verified, kind)
	}

	earlier := dbtest.InsertAccount(t, ctx, pool, "")
	if err := store.ApplyDiscordRoleVerification(ctx, earlier, discordRoleVerificationCheck{Source: "oauth_login", LookupStatus: "matched", Roles: []discordAcademicRole{role(115)}}); err != nil {
		t.Fatal(err)
	}
	if status, _, kind := identity(earlier); status != "senior" || kind == nil || *kind != "senior" {
		t.Fatalf("earlier-year identity = %s %v", status, kind)
	}

	parent := dbtest.InsertAccount(t, ctx, pool, "")
	if _, err := pool.Exec(ctx, `UPDATE accounts SET identity_status = 'parent', school_identity_verified = TRUE, identity_type = 'parent' WHERE id = $1`, parent); err != nil {
		t.Fatal(err)
	}
	if err := store.ApplyDiscordRoleVerification(ctx, parent, discordRoleVerificationCheck{Source: "oauth_bind", LookupStatus: "matched", Roles: []discordAcademicRole{role(116)}}); err != nil {
		t.Fatal(err)
	}
	if status, _, _ := identity(parent); status != "parent" {
		t.Fatalf("parent overwritten: %s", status)
	}

	failed := dbtest.InsertAccount(t, ctx, pool, "")
	if err := store.ApplyDiscordRoleVerification(ctx, failed, discordRoleVerificationCheck{Source: "oauth_bind", LookupStatus: "lookup_failed", ErrorCode: "http_status_500"}); err != nil {
		t.Fatal(err)
	}
	if status, _, _ := identity(failed); status != "temporary" {
		t.Fatalf("failed lookup changed identity: %s", status)
	}

	var skip *string
	if err := pool.QueryRow(ctx, `SELECT skip_reason FROM discord_role_verification_checks WHERE account_id = $1`, parent).Scan(&skip); err != nil || skip == nil || *skip != "identity_type_preserved" {
		t.Fatalf("parent skip reason = %v, %v", skip, err)
	}
	var checks int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM discord_role_verification_checks`).Scan(&checks); err != nil || checks != 4 {
		t.Fatalf("checks = %d, %v", checks, err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM discord_role_verification_checks`); err == nil {
		t.Fatal("role checks must be append-only")
	}
}

func TestUpsertDiscordLink(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	store, err := NewPostgresStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	first := dbtest.InsertAccount(t, ctx, pool, "")
	second := dbtest.InsertAccount(t, ctx, pool, "")
	if err := store.UpsertDiscordLink(ctx, first, []byte("c1"), []byte("hash")); err != nil {
		t.Fatal(err)
	}
	if err := store.UpsertDiscordLink(ctx, first, []byte("c2"), []byte("hash")); err != nil {
		t.Fatal(err)
	}
	// The same Discord ID moving to another account releases the old link.
	if err := store.UpsertDiscordLink(ctx, second, []byte("c3"), []byte("hash")); err != nil {
		t.Fatal(err)
	}
	var owner uuid.UUID
	var n int
	if err := pool.QueryRow(ctx, `SELECT account_id, count(*) OVER () FROM account_discord_links`).Scan(&owner, &n); err != nil || owner != second || n != 1 {
		t.Fatalf("links = %v x%d, %v", owner, n, err)
	}
}
