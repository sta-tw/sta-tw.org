package admin

import (
	"context"
	"encoding/json"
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

const previewFrontendPromotionKey = "preview_frontend_promotion"

type previewPromotion struct {
	ID           string     `json:"id"`
	Status       string     `json:"status"`
	RequestedAt  time.Time  `json:"requested_at"`
	RequestedBy  string     `json:"requested_by"`
	StartedAt    *time.Time `json:"started_at,omitempty"`
	CompletedAt  *time.Time `json:"completed_at,omitempty"`
	SourceSHA256 string     `json:"source_sha256,omitempty"`
	Error        string     `json:"error,omitempty"`
}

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

func readPreviewPromotion(ctx context.Context, queryer interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}) (*previewPromotion, error) {
	var raw string
	err := queryer.QueryRow(ctx, `SELECT value FROM app_settings WHERE key = $1`, previewFrontendPromotionKey).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var promotion previewPromotion
	if err := json.Unmarshal([]byte(raw), &promotion); err != nil {
		return nil, err
	}
	return &promotion, nil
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
	promotion, err := readPreviewPromotion(r.Context(), h.pool)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"value": enabled, "is_set": isSet, "updated_at": updatedAt, "promotion": promotion,
	})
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
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	defer func() { _ = tx.Rollback(r.Context()) }()

	// Serialize mode changes and publish requests, including the first write
	// when the default-maintenance row does not exist yet.
	if _, err := tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(1481401)`); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	var currentMode string
	modeErr := tx.QueryRow(r.Context(), `SELECT value FROM app_settings WHERE key = $1 FOR UPDATE`, previewMaintenanceKey).Scan(&currentMode)
	if modeErr != nil && !errors.Is(modeErr, pgx.ErrNoRows) {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	maintenanceEnabled := errors.Is(modeErr, pgx.ErrNoRows) || currentMode != "false"
	promotion, err := readPreviewPromotion(r.Context(), tx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}

	if body.Value {
		if promotion != nil && promotion.Status == "running" {
			writeError(w, http.StatusConflict, "preview_promotion_running", "開發版正在發布，完成後才能重新開啟維護模式。")
			return
		}
		cancelledQueuedPromotion := promotion != nil && promotion.Status == "queued"
		if err := putPreviewMaintenanceSetting(r.Context(), tx, "true", session.Session.Account.ID); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
			return
		}
		if cancelledQueuedPromotion {
			promotion.Status = "cancelled" //nolint:misspell // stored promotion status value
			now := time.Now().UTC()
			promotion.CompletedAt = &now
			if err := putPreviewPromotion(r.Context(), tx, promotion, session.Session.Account.ID); err != nil {
				writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
				return
			}
		}
		if !maintenanceEnabled || cancelledQueuedPromotion {
			after := map[string]any{"value": true}
			reason := "preview maintenance mode enabled"
			if cancelledQueuedPromotion {
				after["promotion_id"] = promotion.ID
				after["promotion_status"] = "cancelled"         //nolint:misspell // stored promotion status value
				reason = "preview frontend promotion cancelled" //nolint:misspell // audit reason matches stored status
			}
			if err := writePreviewMaintenanceAudit(r.Context(), tx, session.Session.Account.ID, after, reason); err != nil {
				writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
				return
			}
		}
		if err := tx.Commit(r.Context()); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
			return
		}
		writeJSON(w, http.StatusOK, previewMaintenanceResponse(true, promotion))
		return
	}

	if promotion != nil && (promotion.Status == "queued" || promotion.Status == "running") {
		if err := tx.Commit(r.Context()); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
			return
		}
		w.Header().Set("Retry-After", "5")
		writeJSON(w, http.StatusAccepted, previewMaintenanceResponse(true, promotion))
		return
	}
	if !maintenanceEnabled && promotion != nil && promotion.Status == "succeeded" {
		if err := tx.Commit(r.Context()); err != nil {
			writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
			return
		}
		writeJSON(w, http.StatusOK, previewMaintenanceResponse(false, promotion))
		return
	}

	requestedAt := time.Now().UTC()
	promotion = &previewPromotion{
		ID:          uuid.NewString(),
		Status:      "queued",
		RequestedAt: requestedAt,
		RequestedBy: session.Session.Account.ID.String(),
	}
	if err := putPreviewMaintenanceSetting(r.Context(), tx, "true", session.Session.Account.ID); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	if err := putPreviewPromotion(r.Context(), tx, promotion, session.Session.Account.ID); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	if err := writePreviewMaintenanceAudit(r.Context(), tx, session.Session.Account.ID, map[string]any{
		"value": true, "requested_value": false, "promotion_id": promotion.ID, "promotion_status": promotion.Status,
	}, "preview frontend promotion queued"); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	w.Header().Set("Retry-After", "5")
	writeJSON(w, http.StatusAccepted, previewMaintenanceResponse(true, promotion))
}

func putPreviewMaintenanceSetting(ctx context.Context, tx pgx.Tx, value string, accountID uuid.UUID) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO app_settings (key, value, updated_by)
		VALUES ($1, $2, $3)
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP, updated_by = EXCLUDED.updated_by
	`, previewMaintenanceKey, value, accountID)
	return err
}

func putPreviewPromotion(ctx context.Context, tx pgx.Tx, promotion *previewPromotion, accountID uuid.UUID) error {
	value, err := json.Marshal(promotion)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO app_settings (key, value, updated_by)
		VALUES ($1, $2, $3)
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP, updated_by = EXCLUDED.updated_by
	`, previewFrontendPromotionKey, string(value), accountID)
	return err
}

func writePreviewMaintenanceAudit(ctx context.Context, tx pgx.Tx, accountID uuid.UUID, after map[string]any, reason string) error {
	data, err := json.Marshal(after)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO audit_log (actor_account_id, action, entity_type, entity_key, after_data, reason)
		VALUES ($1, 'update', 'app_setting', $2, $3::jsonb, $4)
	`, accountID, previewMaintenanceKey, string(data), reason)
	return err
}

func previewMaintenanceResponse(value bool, promotion *previewPromotion) map[string]any {
	return map[string]any{"value": value, "promotion": promotion}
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
