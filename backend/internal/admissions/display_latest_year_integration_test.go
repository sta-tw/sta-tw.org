//go:build integration

package admissions

import (
	"context"
	"testing"

	"sta-backend/internal/dbtest"
)

func TestDisplayYearSwitchRecordsVerificationAnnouncement(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	admin := dbtest.InsertAdmin(t, ctx, pool)
	if _, err := pool.Exec(ctx, `DELETE FROM app_settings WHERE key IN ('admissions_display_latest_year', 'verification_open_announced_year', 'verification_open_dispatched_year')`); err != nil {
		t.Fatal(err)
	}
	announced := func() string {
		var value string
		_ = pool.QueryRow(ctx, `SELECT value FROM app_settings WHERE key = 'verification_open_announced_year'`).Scan(&value)
		return value
	}
	steps := []struct {
		year int
		want string
	}{
		{116, "116"}, // first switch announces
		{116, "116"}, // same year: no change
		{117, "117"}, // newer year announces
		{116, "117"}, // moving back never lowers it
		{117, "117"}, // returning to an announced year stays silent
	}
	for _, step := range steps {
		if err := repo.SetDisplayLatestAcademicYear(ctx, admin, step.year); err != nil {
			t.Fatal(err)
		}
		if got := announced(); got != step.want {
			t.Fatalf("after %d announced = %q, want %q", step.year, got, step.want)
		}
	}
}
