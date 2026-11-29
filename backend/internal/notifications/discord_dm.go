package notifications

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"sta-backend/internal/auth"
)

// DiscordDMTask is one claimed discord_dm_outbox row. RecipientCiphertext is
// empty when the account no longer has a Discord link.
type DiscordDMTask struct {
	ID                  uuid.UUID
	AccountID           uuid.UUID
	PayloadCiphertext   []byte
	RecipientCiphertext []byte
}

type DiscordDMStore interface {
	ClaimDiscordDMs(context.Context, int) ([]DiscordDMTask, error)
	MarkDiscordDMSent(context.Context, uuid.UUID) error
	// MarkDiscordDMFailed records a failure. permanent ends the row as failed;
	// otherwise it is retried after retryAfter until max_attempts.
	MarkDiscordDMFailed(ctx context.Context, id uuid.UUID, message string, permanent bool, retryAfter time.Duration) error
}

type DiscordDMSender interface {
	SendDirectMessage(ctx context.Context, userID, content string) error
}

// DiscordSendError classifies a Discord API failure.
type DiscordSendError struct {
	Status     int
	Permanent  bool
	RetryAfter time.Duration
}

func (e *DiscordSendError) Error() string {
	return fmt.Sprintf("discord direct message: status %d", e.Status)
}

// ClassifyDiscordStatus maps a Discord HTTP status to a retry decision: 403
// (DMs closed or no shared guild) and other 4xx are permanent; 429 and 5xx are
// retried with backoff.
func ClassifyDiscordStatus(status int) (permanent bool) {
	switch {
	case status == http.StatusTooManyRequests:
		return false
	case status >= 500:
		return false
	case status >= 400:
		return true
	default:
		return false
	}
}

// HTTPDiscordDMSender opens a DM channel with the bot token and posts one
// message. Mentions are disabled so a message can never ping anyone.
type HTTPDiscordDMSender struct {
	token   string
	baseURL string
	client  *http.Client
}

func NewHTTPDiscordDMSender(token string) (*HTTPDiscordDMSender, error) {
	token = strings.TrimSpace(token)
	if token == "" {
		return nil, errors.New("discord bot token is required")
	}
	return &HTTPDiscordDMSender{token: token, baseURL: "https://discord.com/api/v10", client: &http.Client{Timeout: 15 * time.Second}}, nil
}

// WithBaseURL points the sender at a test server.
func (s *HTTPDiscordDMSender) WithBaseURL(baseURL string) *HTTPDiscordDMSender {
	s.baseURL = strings.TrimRight(baseURL, "/")
	return s
}

func (s *HTTPDiscordDMSender) SendDirectMessage(ctx context.Context, userID, content string) error {
	for _, c := range userID {
		if c < '0' || c > '9' {
			return &DiscordSendError{Status: http.StatusBadRequest, Permanent: true}
		}
	}
	if userID == "" {
		return &DiscordSendError{Status: http.StatusBadRequest, Permanent: true}
	}
	var channel struct {
		ID string `json:"id"`
	}
	if err := s.post(ctx, "/users/@me/channels", map[string]string{"recipient_id": userID}, &channel); err != nil {
		return err
	}
	if channel.ID == "" {
		return errors.New("discord direct message: empty channel id")
	}
	message := map[string]any{"content": content, "allowed_mentions": map[string]any{"parse": []string{}}}
	return s.post(ctx, "/channels/"+channel.ID+"/messages", message, nil)
}

func (s *HTTPDiscordDMSender) post(ctx context.Context, path string, body any, out any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, s.baseURL+path, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bot "+s.token)
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", "application/json")
	response, err := s.client.Do(request)
	if err != nil {
		return fmt.Errorf("discord direct message request: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 64<<10))
		sendErr := &DiscordSendError{Status: response.StatusCode, Permanent: ClassifyDiscordStatus(response.StatusCode)}
		if seconds, parseErr := strconv.ParseFloat(response.Header.Get("Retry-After"), 64); parseErr == nil && seconds > 0 {
			sendErr.RetryAfter = time.Duration(seconds * float64(time.Second))
		}
		return sendErr
	}
	if out == nil {
		_, _ = io.Copy(io.Discard, io.LimitReader(response.Body, 64<<10))
		return nil
	}
	return json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(out)
}

// DiscordDMWorker drains discord_dm_outbox.
type DiscordDMWorker struct {
	Store        DiscordDMStore
	Sender       DiscordDMSender
	Cipher       *auth.FieldCipher
	BatchSize    int
	PollInterval time.Duration
	Logger       *slog.Logger
}

func (w *DiscordDMWorker) ProcessOnce(ctx context.Context) error {
	if w == nil || w.Store == nil || w.Sender == nil || w.Cipher == nil {
		return errors.New("discord DM worker is not configured")
	}
	batch := w.BatchSize
	if batch < 1 || batch > 100 {
		batch = 20
	}
	tasks, err := w.Store.ClaimDiscordDMs(ctx, batch)
	if err != nil {
		return err
	}
	var firstErr error
	record := func(err error) {
		if err != nil && firstErr == nil {
			firstErr = err
		}
	}
	for _, task := range tasks {
		if len(task.RecipientCiphertext) == 0 {
			record(w.Store.MarkDiscordDMFailed(ctx, task.ID, "discord_not_linked", true, 0))
			continue
		}
		userID, err := w.Cipher.Open(task.RecipientCiphertext)
		var payload DiscordDMPayload
		if err == nil {
			var text string
			if text, err = w.Cipher.Open(task.PayloadCiphertext); err == nil {
				err = json.Unmarshal([]byte(text), &payload)
			}
		}
		if err != nil {
			record(w.Store.MarkDiscordDMFailed(ctx, task.ID, "payload_unreadable", true, 0))
			continue
		}
		if err := w.Sender.SendDirectMessage(ctx, userID, payload.Content); err != nil {
			var sendErr *DiscordSendError
			permanent := false
			var retryAfter time.Duration
			if errors.As(err, &sendErr) {
				permanent = sendErr.Permanent
				retryAfter = sendErr.RetryAfter
			}
			record(w.Store.MarkDiscordDMFailed(ctx, task.ID, safeEmailError(err), permanent, retryAfter))
			continue
		}
		record(w.Store.MarkDiscordDMSent(ctx, task.ID))
	}
	return firstErr
}

func (w *DiscordDMWorker) Run(ctx context.Context) error {
	interval := w.PollInterval
	if interval <= 0 {
		interval = 2 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if err := w.ProcessOnce(ctx); err != nil && w.Logger != nil {
			w.Logger.Warn("discord DM delivery pass failed", "error", safeEmailError(err))
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}

func (r *PostgresRepository) ClaimDiscordDMs(ctx context.Context, limit int) ([]DiscordDMTask, error) {
	if limit < 1 || limit > 100 {
		limit = 20
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	rows, err := tx.Query(ctx, `
		SELECT o.id::text, o.account_id::text, o.payload_ciphertext, l.discord_user_id_ciphertext
		FROM discord_dm_outbox o
		LEFT JOIN account_discord_links l ON l.account_id = o.account_id
		WHERE (o.status = 'pending' AND o.next_attempt_at <= CURRENT_TIMESTAMP)
		   OR (o.status = 'processing' AND o.updated_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes')
		ORDER BY o.created_at
		LIMIT $1
		FOR UPDATE OF o SKIP LOCKED
	`, limit)
	if err != nil {
		return nil, err
	}
	tasks := make([]DiscordDMTask, 0, limit)
	for rows.Next() {
		var task DiscordDMTask
		var idText, accountText string
		if err := rows.Scan(&idText, &accountText, &task.PayloadCiphertext, &task.RecipientCiphertext); err != nil {
			rows.Close()
			return nil, err
		}
		if task.ID, err = uuid.Parse(idText); err != nil {
			rows.Close()
			return nil, err
		}
		if task.AccountID, err = uuid.Parse(accountText); err != nil {
			rows.Close()
			return nil, err
		}
		tasks = append(tasks, task)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	for _, task := range tasks {
		if _, err := tx.Exec(ctx, `UPDATE discord_dm_outbox SET status = 'processing', attempts = attempts + 1 WHERE id = $1`, task.ID); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return tasks, nil
}

func (r *PostgresRepository) MarkDiscordDMSent(ctx context.Context, id uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `UPDATE discord_dm_outbox SET status = 'sent', last_error = NULL WHERE id = $1`, id)
	return err
}

func (r *PostgresRepository) MarkDiscordDMFailed(ctx context.Context, id uuid.UUID, message string, permanent bool, retryAfter time.Duration) error {
	if len(message) > 500 {
		message = message[:500]
	}
	if retryAfter < 0 || retryAfter > time.Hour {
		retryAfter = time.Hour
	}
	_, err := r.pool.Exec(ctx, `
		UPDATE discord_dm_outbox
		SET status = CASE
				WHEN $3 THEN 'failed'
				WHEN attempts >= max_attempts THEN 'abandoned'
				ELSE 'pending'
			END,
			last_error = $2,
			next_attempt_at = CURRENT_TIMESTAMP + GREATEST(
				INTERVAL '30 seconds' * LEAST(GREATEST(attempts, 1), 10),
				make_interval(secs => $4::double precision)
			)
		WHERE id = $1
	`, id, message, permanent, retryAfter.Seconds())
	return err
}
