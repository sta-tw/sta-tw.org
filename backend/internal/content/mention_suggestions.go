package content

import (
	"context"
	"net/http"
	"regexp"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
)

const mentionSuggestionLimit = 8

var mentionSuggestionQueryPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]{0,32}$`)

type mentionSuggestionRepository interface {
	MentionSuggestions(context.Context, uuid.UUID, string, int) ([]MentionSuggestion, error)
}

func (h *Handler) mentionSuggestions(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireAuth(w, r)
	if !ok {
		return
	}
	accountID := session.Session.Account.ID
	if !h.checkRateLimit(w, r, h.mentionLimiter, "content-mention-suggestions", accountID.String(), 60, time.Minute) {
		return
	}

	query := r.URL.Query().Get("q")
	if !utf8.ValidString(query) || !mentionSuggestionQueryPattern.MatchString(query) {
		writeContentError(w, http.StatusBadRequest, "invalid_query", "mention query is invalid")
		return
	}

	repository, ok := h.repository.(mentionSuggestionRepository)
	if !ok {
		writeContentError(w, http.StatusServiceUnavailable, "mention_suggestions_unavailable", "mention suggestions are unavailable")
		return
	}
	suggestions, err := repository.MentionSuggestions(r.Context(), accountID, query, mentionSuggestionLimit)
	if err != nil {
		writeContentError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeContentJSON(w, http.StatusOK, map[string]any{"data": suggestions})
}

func (r *PostgresRepository) MentionSuggestions(ctx context.Context, requesterID uuid.UUID, prefix string, limit int) ([]MentionSuggestion, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT a.username,
		       COALESCE(NULLIF(btrim(p.display_name), ''), a.username)
		FROM accounts a
		LEFT JOIN account_profiles p ON p.account_id = a.id
		WHERE a.account_status = 'active'
		  AND a.id <> $1
		  AND length(a.username) BETWEEN 3 AND 32
		  AND a.username ~ '^[A-Za-z0-9_.-]{3,32}$'
		  AND right(a.username, 1) <> '.'
		  AND COALESCE(p.profile_visibility, 'public') <> 'private'
		  AND left(lower(a.username), length($2)) = lower($2)
		ORDER BY lower(a.username), a.id
		LIMIT $3
	`, requesterID, prefix, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	suggestions := make([]MentionSuggestion, 0, limit)
	for rows.Next() {
		var suggestion MentionSuggestion
		if err := rows.Scan(&suggestion.Username, &suggestion.DisplayName); err != nil {
			return nil, err
		}
		suggestions = append(suggestions, suggestion)
	}
	return suggestions, rows.Err()
}
