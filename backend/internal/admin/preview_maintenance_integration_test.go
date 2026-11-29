//go:build integration

package admin

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"sta-backend/internal/dbtest"
)

func TestPreviewMaintenanceSetting(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	h := &Handler{pool: pool}

	if _, err := pool.Exec(ctx, `DELETE FROM app_settings WHERE key = $1`, previewMaintenanceKey); err != nil {
		t.Fatal(err)
	}
	enabled, _, isSet, err := h.previewMaintenanceEnabled(ctx)
	if err != nil || !enabled || isSet {
		t.Fatalf("unset setting = %v, set=%v, err=%v; want maintenance on by default", enabled, isSet, err)
	}

	if _, err := pool.Exec(ctx, `INSERT INTO app_settings (key, value) VALUES ($1, 'false')`, previewMaintenanceKey); err != nil {
		t.Fatal(err)
	}
	enabled, _, isSet, err = h.previewMaintenanceEnabled(ctx)
	if err != nil || enabled || !isSet {
		t.Fatalf("stored false = %v, set=%v, err=%v", enabled, isSet, err)
	}

	// With maintenance off the gate sends everyone to the stable site.
	rec := httptest.NewRecorder()
	h.previewGate(rec, httptest.NewRequest(http.MethodGet, "/api/v1/preview-gate", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("gate with maintenance off = %d %q", rec.Code, rec.Header().Get("Cache-Control"))
	}

	if _, err := pool.Exec(ctx, `UPDATE app_settings SET value = 'true' WHERE key = $1`, previewMaintenanceKey); err != nil {
		t.Fatal(err)
	}
	enabled, _, _, err = h.previewMaintenanceEnabled(ctx)
	if err != nil || !enabled {
		t.Fatalf("stored true = %v, err=%v", enabled, err)
	}

	accountID := dbtest.InsertAccount(t, ctx, pool, "preview-gate-user")
	if isAdmin, err := h.hasAdminRole(ctx, accountID); err != nil || isAdmin {
		t.Fatalf("plain account admin = %v, err=%v", isAdmin, err)
	}
	adminID := dbtest.InsertAdmin(t, ctx, pool)
	if isAdmin, err := h.hasAdminRole(ctx, adminID); err != nil || !isAdmin {
		t.Fatalf("admin account admin = %v, err=%v", isAdmin, err)
	}
}
