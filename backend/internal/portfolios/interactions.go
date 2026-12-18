package portfolios

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"sta-backend/internal/auth"
	"sta-backend/internal/contentviews"
	"sta-backend/internal/notifications"
	"sta-backend/internal/security"
)

const viewsPerMinute = 60

// Notifier is satisfied by *notifications.PostgresRepository.
type Notifier interface {
	Notify(ctx context.Context, accountID uuid.UUID, kind, dedupKey, title, body, link string) (bool, error)
}

// ViewRecorder is satisfied by *contentviews.Recorder.
type ViewRecorder interface {
	Record(ctx context.Context, targetType string, targetID, ownerID uuid.UUID, viewer *uuid.UUID, ipHash []byte) (contentviews.Result, error)
}

// ConfigureNotifier enables portfolio like notifications.
func (h *Handler) ConfigureNotifier(notifier Notifier) { h.notifier = notifier }

// ConfigureViews enables POST /api/v1/portfolios/{id}/views.
func (h *Handler) ConfigureViews(recorder ViewRecorder) {
	h.views = recorder
	if h.viewLimiter == nil {
		h.viewLimiter = security.NewFixedWindowLimiter(viewsPerMinute, time.Minute, 10000)
	}
}

// Label returns the human-readable name of a portfolio for notifications.
func (r *PostgresRepository) Label(ctx context.Context, portfolioID uuid.UUID) (string, error) {
	var year int
	var school, program string
	err := r.pool.QueryRow(ctx, `SELECT academic_year, school_name, program_name FROM portfolios WHERE id = $1`, portfolioID).Scan(&year, &school, &program)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%d %s %s", year, school, program), nil
}

type labelRepository interface {
	Label(context.Context, uuid.UUID) (string, error)
}

func (h *Handler) notifyLike(r *http.Request, liker auth.Account, access Access) {
	labels, ok := h.repository.(labelRepository)
	if h.notifier == nil || !ok || access.OwnerAccountID == liker.ID {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 10*time.Second)
	defer cancel()
	label, err := labels.Label(ctx, access.PortfolioID)
	if err != nil {
		slog.WarnContext(ctx, "portfolio like notification lookup failed", "error", err)
		return
	}
	message := liker.Username + " 按讚了你的備審（" + label + "）"
	if _, err := h.notifier.Notify(ctx, access.OwnerAccountID, notifications.KindPortfolioLikes,
		"portfolio_likes:"+access.PortfolioID.String()+":"+liker.ID.String(), message, message+"。", "/account/portfolio/"); err != nil {
		slog.WarnContext(ctx, "portfolio like notification failed", "error", err)
	}
}

// recordView counts one view of an approved exchange or public portfolio
// that the caller may see. The owner's own views answer 204 uncounted.
func (h *Handler) recordView(w http.ResponseWriter, r *http.Request) {
	if h.views == nil {
		writeError(w, http.StatusServiceUnavailable, "views_unavailable", "view counting is unavailable")
		return
	}
	ipHash := h.authService.HashClientIP(r)
	rateKey := "unknown"
	if len(ipHash) > 0 {
		rateKey = hex.EncodeToString(ipHash)
	}
	now := time.Now()
	limit := h.viewLimiter.Take(rateKey, now)
	security.WriteRateLimitHeaders(w, limit, now)
	allowed, err := security.CheckDistributed(r.Context(), h.distributedLimiter, limit.Allowed, "portfolio-view", rateKey, viewsPerMinute, time.Minute, now)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "rate_limit_unavailable", "rate limiting is temporarily unavailable")
		return
	}
	if !allowed {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "too many requests")
		return
	}
	portfolioID, ok := pathID(w, r, "portfolioID")
	if !ok {
		return
	}
	viewer := h.optionalViewer(r)
	access, ok := h.requireVisible(w, r, viewer, portfolioID)
	if !ok {
		return
	}
	if viewer.ID != uuid.Nil && viewer.ID == access.OwnerAccountID {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if access.ReviewStatus != StatusApproved || (access.Visibility != VisibilityPublic && access.Visibility != VisibilityPublicExchange && access.Visibility != VisibilityExchange) {
		writeError(w, http.StatusNotFound, "not_found", "portfolio not found")
		return
	}
	var viewerID *uuid.UUID
	if viewer.ID != uuid.Nil {
		id := viewer.ID
		viewerID = &id
	}
	if viewerID == nil && len(ipHash) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if _, err := h.views.Record(r.Context(), contentviews.TargetPortfolio, portfolioID, access.OwnerAccountID, viewerID, ipHash); err != nil {
		writeError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

// notifyReview tells the owner an admin approved or rejected the portfolio.
// Failures are logged, never returned.
func (h *Handler) notifyReview(r *http.Request, portfolioID uuid.UUID, input ReviewInput) {
	labels, ok := h.repository.(labelRepository)
	if h.notifier == nil || !ok {
		return
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 10*time.Second)
	defer cancel()
	access, err := h.repository.GetAccess(ctx, portfolioID)
	if err != nil || access.OwnerAccountID == uuid.Nil {
		slog.WarnContext(ctx, "portfolio review notification lookup failed", "error", err)
		return
	}
	label, err := labels.Label(ctx, portfolioID)
	if err != nil {
		slog.WarnContext(ctx, "portfolio review notification lookup failed", "error", err)
		return
	}
	var message, body string
	if input.Approved {
		message = "你的備審（" + label + "）已通過審核"
		body = message + "。"
	} else {
		message = "你的備審（" + label + "）未通過審核"
		body = message + "。原因：" + strings.TrimSpace(input.Reason)
	}
	dedup := "content_review:portfolio:" + portfolioID.String() + ":" + time.Now().UTC().Format(time.RFC3339Nano)
	if _, err := h.notifier.Notify(ctx, access.OwnerAccountID, notifications.KindContentReview,
		dedup, message, body, "/account/portfolio/"); err != nil {
		slog.WarnContext(ctx, "portfolio review notification failed", "error", err)
	}
}
