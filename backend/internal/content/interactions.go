package content

import (
	"context"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"sta-backend/internal/auth"
	"sta-backend/internal/contentviews"
	"sta-backend/internal/notifications"
)

// Notifier is satisfied by *notifications.PostgresRepository.
type Notifier interface {
	Notify(ctx context.Context, accountID uuid.UUID, kind, dedupKey, title, body, link string) (bool, error)
}

// ViewRecorder is satisfied by *contentviews.Recorder.
type ViewRecorder interface {
	Record(ctx context.Context, targetType string, targetID, ownerID uuid.UUID, viewer *uuid.UUID, ipHash []byte) (contentviews.Result, error)
}

// MentionTarget is an account that may be notified about a mention.
type MentionTarget struct {
	AccountID uuid.UUID
	Username  string
}

// interactionRepository provides the lookups behind interaction
// notifications and view counting.
type interactionRepository interface {
	ThreadNotificationTarget(ctx context.Context, threadID uuid.UUID) (uuid.UUID, string, error)
	ExperienceNotificationTarget(ctx context.Context, experienceID uuid.UUID) (uuid.UUID, string, error)
	MentionTargets(ctx context.Context, usernames []string) ([]MentionTarget, error)
	ViewableExperienceOwner(ctx context.Context, experienceID uuid.UUID) (uuid.UUID, error)
}

// ConfigureNotifier enables forum reply/mention and article reaction
// notifications.
func (h *Handler) ConfigureNotifier(notifier Notifier) { h.notifier = notifier }

// ConfigureViews enables POST /api/v1/experiences/{id}/views.
func (h *Handler) ConfigureViews(recorder ViewRecorder) { h.views = recorder }

func (r *PostgresRepository) ThreadNotificationTarget(ctx context.Context, threadID uuid.UUID) (uuid.UUID, string, error) {
	var author uuid.UUID
	var title string
	err := r.pool.QueryRow(ctx, `SELECT account_id, title FROM forum_threads WHERE id = $1`, threadID).Scan(&author, &title)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, "", ErrNotFound
	}
	return author, title, err
}

func (r *PostgresRepository) ExperienceNotificationTarget(ctx context.Context, experienceID uuid.UUID) (uuid.UUID, string, error) {
	var author uuid.UUID
	var title string
	err := r.pool.QueryRow(ctx, `
		SELECT e.author_account_id, COALESCE(rv.title, '')
		FROM experiences e
		LEFT JOIN experience_revisions rv ON rv.id = e.current_public_revision_id
		WHERE e.id = $1
	`, experienceID).Scan(&author, &title)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, "", ErrNotFound
	}
	return author, title, err
}

// MentionTargets resolves usernames to active accounts whose profile is not
// private.
func (r *PostgresRepository) MentionTargets(ctx context.Context, usernames []string) ([]MentionTarget, error) {
	if len(usernames) == 0 {
		return nil, nil
	}
	rows, err := r.pool.Query(ctx, `
		SELECT a.id, a.username
		FROM accounts a
		LEFT JOIN account_profiles p ON p.account_id = a.id
		WHERE lower(a.username) = ANY($1) AND a.account_status = 'active'
		  AND COALESCE(p.profile_visibility, 'public') <> 'private'
	`, usernames)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]MentionTarget, 0, len(usernames))
	for rows.Next() {
		var target MentionTarget
		if err := rows.Scan(&target.AccountID, &target.Username); err != nil {
			return nil, err
		}
		out = append(out, target)
	}
	return out, rows.Err()
}

// ViewableExperienceOwner returns the author of a published, approved
// article; anything else is ErrNotFound.
func (r *PostgresRepository) ViewableExperienceOwner(ctx context.Context, experienceID uuid.UUID) (uuid.UUID, error) {
	var author uuid.UUID
	err := r.pool.QueryRow(ctx, `
		SELECT e.author_account_id
		FROM experiences e
		JOIN experience_revisions rv ON rv.id = e.current_public_revision_id
		WHERE e.id = $1 AND e.visibility = 'published' AND rv.review_status = 'approved'
	`, experienceID).Scan(&author)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrNotFound
	}
	return author, err
}

func (h *Handler) recordExperienceView(w http.ResponseWriter, r *http.Request) {
	repository, ok := h.repository.(interactionRepository)
	if h.views == nil || !ok {
		writeContentError(w, http.StatusServiceUnavailable, "views_unavailable", "view counting is unavailable")
		return
	}
	ipHash := h.authService.HashClientIP(r)
	rateKey := "unknown"
	if len(ipHash) > 0 {
		rateKey = hex.EncodeToString(ipHash)
	}
	if !h.checkRateLimit(w, r, h.viewLimiter, "content-view", rateKey, viewsPerMinute, time.Minute) {
		return
	}
	experienceID, err := uuid.Parse(r.PathValue("experienceID"))
	if err != nil {
		writeContentError(w, http.StatusBadRequest, "invalid_experience_id", "experience id is invalid")
		return
	}
	owner, err := repository.ViewableExperienceOwner(r.Context(), experienceID)
	if errors.Is(err, ErrNotFound) {
		writeContentError(w, http.StatusNotFound, "not_found", "experience not found")
		return
	}
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	viewer := h.optionalAccountID(r)
	if viewer == nil && len(ipHash) == 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if _, err := h.views.Record(r.Context(), contentviews.TargetExperience, experienceID, owner, viewer, ipHash); err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

const viewsPerMinute = 60

func notificationContext(r *http.Request) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(r.Context()), 10*time.Second)
}

func excerpt(text string, limit int) string {
	text = strings.Join(strings.Fields(text), " ")
	if utf8.RuneCountInString(text) <= limit {
		return text
	}
	return string([]rune(text)[:limit]) + "…"
}

func forumThreadLink(threadID uuid.UUID) string {
	return "/forum/?thread=" + threadID.String()
}

// notifyForumPost sends forum_replies to the thread author and
// forum_mentions to mentioned accounts. Failures are logged, never returned.
func (h *Handler) notifyForumPost(r *http.Request, actor auth.Account, threadID, postID uuid.UUID, mentionText, body string, isReply bool) {
	repository, ok := h.repository.(interactionRepository)
	if h.notifier == nil || !ok {
		return
	}
	ctx, cancel := notificationContext(r)
	defer cancel()
	threadAuthor, threadTitle, err := repository.ThreadNotificationTarget(ctx, threadID)
	if err != nil {
		slog.WarnContext(ctx, "forum notification target lookup failed", "error", err)
		return
	}
	link := forumThreadLink(threadID)
	alreadyNotified := map[uuid.UUID]struct{}{actor.ID: {}}
	if isReply && threadAuthor != actor.ID {
		title := actor.Username + " 在你的主題「" + threadTitle + "」留言"
		delivered, err := h.notifier.Notify(ctx, threadAuthor, notifications.KindForumReplies, "forum_replies:"+postID.String(), title, excerpt(body, 80), link)
		if err != nil {
			slog.WarnContext(ctx, "forum reply notification failed", "error", err)
		}
		if delivered {
			alreadyNotified[threadAuthor] = struct{}{}
		}
	}
	targets, err := repository.MentionTargets(ctx, ParseMentions(mentionText))
	if err != nil {
		slog.WarnContext(ctx, "forum mention lookup failed", "error", err)
		return
	}
	for _, target := range targets {
		if _, skip := alreadyNotified[target.AccountID]; skip {
			continue
		}
		alreadyNotified[target.AccountID] = struct{}{}
		title := actor.Username + " 在論壇提及你"
		message := actor.Username + " 在主題「" + threadTitle + "」提及你。"
		if _, err := h.notifier.Notify(ctx, target.AccountID, notifications.KindForumMentions, "forum_mentions:"+postID.String()+":"+target.AccountID.String(), title, message, link); err != nil {
			slog.WarnContext(ctx, "forum mention notification failed", "error", err)
		}
	}
}

// notifyExperienceReaction tells an article's author about a new reaction,
// once per reacting account.
func (h *Handler) notifyExperienceReaction(r *http.Request, actor auth.Account, experienceID uuid.UUID) {
	repository, ok := h.repository.(interactionRepository)
	if h.notifier == nil || !ok {
		return
	}
	ctx, cancel := notificationContext(r)
	defer cancel()
	author, title, err := repository.ExperienceNotificationTarget(ctx, experienceID)
	if err != nil || author == actor.ID {
		return
	}
	message := actor.Username + " 按讚了你的文章「" + title + "」"
	if _, err := h.notifier.Notify(ctx, author, notifications.KindExperienceReactions,
		"experience_reactions:"+experienceID.String()+":"+actor.ID.String(), message, message+"。",
		"/article/experience/?id="+experienceID.String()); err != nil {
		slog.WarnContext(ctx, "experience reaction notification failed", "error", err)
	}
}

// notifyExperienceReview tells the author an admin approved or rejected a
// submitted revision. Failures are logged, never returned.
func (h *Handler) notifyExperienceReview(r *http.Request, experience Experience, revisionID uuid.UUID, input ReviewInput) {
	repository, ok := h.repository.(interactionRepository)
	if h.notifier == nil || !ok {
		return
	}
	ctx, cancel := notificationContext(r)
	defer cancel()
	author, _, err := repository.ExperienceNotificationTarget(ctx, experience.ID)
	if err != nil || author == uuid.Nil {
		return
	}
	title := strings.TrimSpace(experience.Title)
	if title == "" {
		title = "未命名文章"
	}
	var message, body string
	if input.Approved {
		message = "你的文章「" + title + "」已通過審核"
		body = message + "，現在已公開。"
	} else {
		message = "你的文章「" + title + "」未通過審核"
		body = message + "。原因：" + strings.TrimSpace(input.Reason)
	}
	if _, err := h.notifier.Notify(ctx, author, notifications.KindContentReview,
		"content_review:experience:"+revisionID.String(), message, body, "/account/articles/"); err != nil {
		slog.WarnContext(ctx, "experience review notification failed", "error", err)
	}
}
