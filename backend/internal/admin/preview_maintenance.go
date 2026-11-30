package admin

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// previewMaintenanceKey is the app_settings row behind the 特.tw preview
// host's mode switch. true = 開發版: admins see the dev_frontend/ build,
// everyone else the maintenance page; false = 一般版: everyone sees the
// same frontend as sta-tw.org (see GET /api/v1/preview-gate). A missing row counts as
// 開發版, so a fresh database never exposes unfinished work by accident.
const previewMaintenanceKey = "preview_maintenance_mode"

func (h *Handler) previewMaintenanceEnabled(ctx context.Context) (enabled bool, updatedAt *time.Time, isSet bool, err error) {
	var value string
	var at time.Time
	err = h.pool.QueryRow(ctx, `SELECT value, updated_at FROM app_settings WHERE key = $1`, previewMaintenanceKey).Scan(&value, &at)
	if errors.Is(err, pgx.ErrNoRows) {
		return true, nil, false, nil
	}
	if err != nil {
		return true, nil, false, err
	}
	return value != "false", &at, true, nil
}

func (h *Handler) getPreviewMaintenance(w http.ResponseWriter, r *http.Request) {
	if _, ok := h.requireAdmin(w, r); !ok {
		return
	}
	enabled, updatedAt, isSet, err := h.previewMaintenanceEnabled(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"value": enabled, "is_set": isSet, "updated_at": updatedAt})
}

func (h *Handler) setPreviewMaintenance(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireAdminMutation(w, r)
	if !ok {
		return
	}
	var body struct {
		Value bool `json:"value"`
	}
	if err := decodeAdminJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_body", "request body is invalid")
		return
	}
	stored := "false"
	if body.Value {
		stored = "true"
	}
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	defer func() { _ = tx.Rollback(r.Context()) }()
	if _, err := tx.Exec(r.Context(), `
		INSERT INTO app_settings (key, value, updated_by)
		VALUES ($1, $2, $3)
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP, updated_by = EXCLUDED.updated_by
	`, previewMaintenanceKey, stored, session.Session.Account.ID); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	if _, err := tx.Exec(r.Context(), `
		INSERT INTO audit_log (actor_account_id, action, entity_type, entity_key, after_data, reason)
		VALUES ($1, 'update', 'app_setting', $2, jsonb_build_object('value', $3::text), 'preview maintenance mode toggled')
	`, session.Session.Account.ID, previewMaintenanceKey, stored); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"value": body.Value})
}

// previewGate is Caddy's routing check for the preview host. The status
// tells Caddy where to send the request; it never returns account data:
//   - 200: 一般版 — serve sta-tw.org's frontend to everyone;
//   - 204: 開發版 and an admin is signed in — serve the dev_frontend/ build;
//   - 401 (not signed in) / 403 (signed in, not an admin): serve the
//     maintenance page (login and static assets still reach the preview).
func (h *Handler) previewGate(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	enabled, _, _, err := h.previewMaintenanceEnabled(r.Context())
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if !enabled {
		w.WriteHeader(http.StatusOK)
		return
	}
	session, err := h.auth.Authenticate(r.Context(), r)
	if err != nil {
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	isAdmin, err := h.hasAdminRole(r.Context(), session.Session.Account.ID)
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	if !isAdmin {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) hasAdminRole(ctx context.Context, accountID uuid.UUID) (bool, error) {
	var isAdmin bool
	err := h.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM account_roles WHERE account_id = $1 AND role = 'admin')`,
		accountID).Scan(&isAdmin)
	return isAdmin, err
}
