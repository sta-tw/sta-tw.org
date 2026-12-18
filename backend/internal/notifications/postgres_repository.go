package notifications

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"sta-backend/internal/auth"
	"sta-backend/internal/pagination"
)

// eventPublisher is satisfied by *events.Hub. It lets a freshly created in-app
// notification wake a live SSE stream without this package importing the hub.
type eventPublisher interface {
	PublishData(ctx context.Context, topic, kind string, data any) error
}

type PostgresRepository struct {
	pool       *pgxpool.Pool
	cipher     *auth.FieldCipher
	publisher  eventPublisher
	dispatcher *Dispatcher
}

func NewPostgresRepository(pool *pgxpool.Pool, cipher *auth.FieldCipher) (*PostgresRepository, error) {
	if pool == nil || cipher == nil {
		return nil, errors.New("notification repository dependencies are missing")
	}
	dispatcher, err := NewDispatcher(cipher, "")
	if err != nil {
		return nil, err
	}
	return &PostgresRepository{pool: pool, cipher: cipher, dispatcher: dispatcher}, nil
}

// ConfigureDelivery sets the public base URL used for links in email and
// Discord messages, and whether the Discord DM channel is available.
func (r *PostgresRepository) ConfigureDelivery(publicBaseURL string, discordDM bool) {
	dispatcher, err := NewDispatcher(r.cipher, publicBaseURL)
	if err != nil {
		return
	}
	dispatcher.EnableDiscordDM(discordDM)
	r.dispatcher = dispatcher
}

// Notify delivers a preference-controlled notification (in-app, email and
// Discord DM according to the recipient's settings).
func (r *PostgresRepository) Notify(ctx context.Context, accountID uuid.UUID, kind, dedupKey, title, body, link string) (bool, error) {
	return r.dispatcher.Notify(ctx, r.pool, accountID, kind, dedupKey, title, body, link)
}

// SetEventPublisher wires an SSE hub so CreateInApp emits a live event.
func (r *PostgresRepository) SetEventPublisher(p eventPublisher) { r.publisher = p }

func (r *PostgresRepository) CreateInApp(ctx context.Context, accountID uuid.UUID, kind, dedupKey, title, body string) (Notification, error) {
	if strings.TrimSpace(kind) == "" || strings.TrimSpace(dedupKey) == "" || strings.TrimSpace(title) == "" || strings.TrimSpace(body) == "" {
		return Notification{}, errors.New("notification data is invalid")
	}
	enabled, err := r.inAppKindEnabled(ctx, accountID, kind)
	if err != nil {
		return Notification{}, err
	}
	if !enabled {
		return Notification{}, nil
	}
	titleCiphertext, err := r.cipher.Seal(title)
	if err != nil {
		return Notification{}, err
	}
	bodyCiphertext, err := r.cipher.Seal(body)
	if err != nil {
		return Notification{}, err
	}
	var notification Notification
	var idText string
	err = r.pool.QueryRow(ctx, `
		INSERT INTO notifications (account_id, kind, dedup_key, title_ciphertext, body_ciphertext)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (account_id, dedup_key) DO NOTHING
		RETURNING id::text, kind, title_ciphertext, body_ciphertext, read_at, created_at
	`, accountID, kind, dedupKey, titleCiphertext, bodyCiphertext).Scan(&idText, &notification.Kind, &titleCiphertext, &bodyCiphertext, &notification.ReadAt, &notification.CreatedAt)
	created := err == nil
	if errors.Is(err, pgx.ErrNoRows) {
		err = r.pool.QueryRow(ctx, `
			SELECT id::text, kind, title_ciphertext, body_ciphertext, read_at, created_at
			FROM notifications
			WHERE account_id = $1 AND dedup_key = $2
		`, accountID, dedupKey).Scan(&idText, &notification.Kind, &titleCiphertext, &bodyCiphertext, &notification.ReadAt, &notification.CreatedAt)
	}
	if err != nil {
		return Notification{}, mapNotificationError(err)
	}
	notification.ID, err = uuid.Parse(idText)
	if err != nil {
		return Notification{}, err
	}
	notification.Title, err = r.cipher.Open(titleCiphertext)
	if err != nil {
		return Notification{}, err
	}
	notification.Body, err = r.cipher.Open(bodyCiphertext)
	if err != nil {
		return Notification{}, err
	}
	if created && r.publisher != nil {
		// Best effort: never fail the write because the live channel is down.
		_ = r.publisher.PublishData(ctx, "notifications:"+accountID.String(), "notification.created", map[string]any{
			"id":         notification.ID,
			"kind":       notification.Kind,
			"created_at": notification.CreatedAt,
		})
	}
	return notification, nil
}

func (r *PostgresRepository) EnqueueEmailForAccount(ctx context.Context, accountID uuid.UUID, dedupKey, subject, text, html, kind string) error {
	return r.EnqueueEmailForAccountWithMaxAttempts(ctx, accountID, dedupKey, subject, text, html, kind, 8)
}

// EnqueueEmailForAccountWithMaxAttempts queues the same durable email payload
// as EnqueueEmailForAccount with a caller-selected retry cap. The database
// constraint currently limits this to 100 attempts.
func (r *PostgresRepository) EnqueueEmailForAccountWithMaxAttempts(ctx context.Context, accountID uuid.UUID, dedupKey, subject, text, html, kind string, maxAttempts int) error {
	if maxAttempts < 1 || maxAttempts > 100 {
		return errors.New("email retry limit must be between 1 and 100")
	}
	enabled, err := r.notificationEmailEnabled(ctx, accountID, kind)
	if err != nil {
		return err
	}
	if !enabled {
		return nil
	}
	var recipientCiphertext []byte
	if err := r.pool.QueryRow(ctx, `SELECT email_ciphertext FROM accounts WHERE id = $1 AND account_status = 'active'`, accountID).Scan(&recipientCiphertext); errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	} else if err != nil {
		return err
	}
	return r.enqueueEmail(ctx, &accountID, nil, recipientCiphertext, dedupKey, subject, text, html, kind, maxAttempts)
}

func (r *PostgresRepository) inAppKindEnabled(ctx context.Context, accountID uuid.UUID, kind string) (bool, error) {
	if !IsPreferenceKind(kind) {
		return true, nil
	}
	preferences, err := r.preferences(ctx, accountID)
	if err != nil {
		return false, err
	}
	return preferences.KindEnabled(kind), nil
}

func (r *PostgresRepository) notificationEmailEnabled(ctx context.Context, accountID uuid.UUID, kind string) (bool, error) {
	// Only optional user-facing notification emails obey these settings. Account
	// security and verification mail use separate kinds and remain deliverable.
	if !IsPreferenceKind(kind) {
		return true, nil
	}
	preferences, err := r.preferences(ctx, accountID)
	if err != nil {
		return false, err
	}
	return preferences.EmailEnabled && preferences.KindEnabled(kind), nil
}

func (r *PostgresRepository) preferences(ctx context.Context, accountID uuid.UUID) (Preferences, error) {
	state, err := loadDeliveryState(ctx, r.pool, accountID)
	if err != nil {
		return Preferences{}, err
	}
	if state.preferences.Kinds == nil {
		return DefaultPreferences(), nil
	}
	return state.preferences, nil
}

func (r *PostgresRepository) EnqueueEmailTo(ctx context.Context, accountID uuid.UUID, recipientCiphertext []byte, dedupKey, subject, text, html string) error {
	return r.enqueueEmail(ctx, &accountID, nil, recipientCiphertext, dedupKey, subject, text, html, "verification", 8)
}

// EnqueueEmailAddress queues a transactional email to an address that is not
// associated with a STA account. Both the recipient and message payload are
// encrypted before they are stored in the shared email outbox.
func (r *PostgresRepository) EnqueueEmailAddress(ctx context.Context, recipient, dedupKey, subject, text string) error {
	recipient = auth.NormalizeEmail(recipient)
	if recipient == "" {
		return errors.New("email recipient is invalid")
	}
	recipientCiphertext, err := r.cipher.Seal(recipient)
	if err != nil {
		return err
	}
	return r.enqueueEmail(ctx, nil, nil, recipientCiphertext, dedupKey, subject, text, "", "admissions_contribution_receipt", 8)
}

func (r *PostgresRepository) enqueueEmail(ctx context.Context, accountID *uuid.UUID, notificationID *uuid.UUID, recipientCiphertext []byte, dedupKey, subject, text, html, kind string, maxAttempts int) error {
	if len(recipientCiphertext) == 0 || strings.TrimSpace(dedupKey) == "" || strings.TrimSpace(subject) == "" || strings.TrimSpace(text) == "" || strings.TrimSpace(kind) == "" {
		return errors.New("email notification data is invalid")
	}
	payload, err := json.Marshal(EmailPayload{Subject: subject, Text: text, HTML: html})
	if err != nil {
		return err
	}
	payloadCiphertext, err := r.cipher.Seal(string(payload))
	if err != nil {
		return err
	}
	_, err = r.pool.Exec(ctx, `
		INSERT INTO email_outbox (account_id, notification_id, dedup_key, recipient_ciphertext, payload_ciphertext, max_attempts)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT DO NOTHING
	`, accountID, notificationID, dedupKey, recipientCiphertext, payloadCiphertext, maxAttempts)
	return mapNotificationError(err)
}

func (r *PostgresRepository) List(ctx context.Context, accountID uuid.UUID, limit int, after pagination.Cursor) ([]Notification, string, error) {
	limit = pagination.ClampLimit(limit, 50, 100)
	var afterTime *time.Time
	var afterID *uuid.UUID
	if !after.Zero() {
		t := after.Time
		id := after.UUID()
		afterTime, afterID = &t, &id
	}
	rows, err := r.pool.Query(ctx, `
		SELECT id::text, kind, title_ciphertext, body_ciphertext, link_ciphertext, read_at, created_at
		FROM notifications
		WHERE account_id = $1
		  AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
		ORDER BY created_at DESC, id DESC
		LIMIT $2
	`, accountID, limit, afterTime, afterID)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	result := make([]Notification, 0)
	for rows.Next() {
		var item Notification
		var idText string
		var titleCiphertext, bodyCiphertext, linkCiphertext []byte
		if err := rows.Scan(&idText, &item.Kind, &titleCiphertext, &bodyCiphertext, &linkCiphertext, &item.ReadAt, &item.CreatedAt); err != nil {
			return nil, "", err
		}
		if len(linkCiphertext) > 0 {
			if item.Link, err = r.cipher.Open(linkCiphertext); err != nil {
				return nil, "", err
			}
		}
		item.ID, err = uuid.Parse(idText)
		if err != nil {
			return nil, "", err
		}
		item.Title, err = r.cipher.Open(titleCiphertext)
		if err != nil {
			return nil, "", err
		}
		item.Body, err = r.cipher.Open(bodyCiphertext)
		if err != nil {
			return nil, "", err
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	var next string
	if n := len(result); n > 0 {
		last := result[n-1]
		next = pagination.Next(n, limit, last.CreatedAt, last.ID)
	}
	return result, next, nil
}

func (r *PostgresRepository) UnreadCount(ctx context.Context, accountID uuid.UUID) (int, error) {
	var count int
	err := r.pool.QueryRow(ctx,
		`SELECT count(*) FROM notifications WHERE account_id = $1 AND read_at IS NULL`,
		accountID).Scan(&count)
	return count, err
}

func (r *PostgresRepository) MarkAllRead(ctx context.Context, accountID uuid.UUID) (int64, error) {
	command, err := r.pool.Exec(ctx,
		`UPDATE notifications SET read_at = CURRENT_TIMESTAMP WHERE account_id = $1 AND read_at IS NULL`,
		accountID)
	if err != nil {
		return 0, err
	}
	return command.RowsAffected(), nil
}

func (r *PostgresRepository) MarkRead(ctx context.Context, accountID, notificationID uuid.UUID) error {
	command, err := r.pool.Exec(ctx, `UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE id = $1 AND account_id = $2`, notificationID, accountID)
	if err != nil {
		return err
	}
	if command.RowsAffected() != 1 {
		return ErrNotFound
	}
	return nil
}

func (r *PostgresRepository) ClaimEmailOutbox(ctx context.Context, limit int) ([]EmailTask, error) {
	if limit < 1 || limit > 100 {
		limit = 20
	}
	rows, err := r.pool.Query(ctx, `
		WITH due AS (
			SELECT id
			FROM email_outbox
			WHERE (status IN ('pending', 'failed') AND available_at <= CURRENT_TIMESTAMP)
			   OR (status = 'processing' AND updated_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes')
			ORDER BY created_at, id
			LIMIT $1
			FOR UPDATE SKIP LOCKED
		), claimed AS (
			UPDATE email_outbox AS outbox
			SET status = CASE WHEN attempt_count >= max_attempts THEN 'abandoned' ELSE 'processing' END,
			    last_error = CASE WHEN attempt_count >= max_attempts
			                      THEN COALESCE(last_error, 'email delivery retry limit reached')
			                      ELSE last_error END,
			    attempt_count = CASE WHEN attempt_count < max_attempts THEN attempt_count + 1 ELSE attempt_count END,
			    updated_at = CURRENT_TIMESTAMP
			FROM due
			WHERE outbox.id = due.id
			RETURNING outbox.id, recipient_ciphertext, payload_ciphertext, created_at, status, attempt_count
		)
		SELECT id, recipient_ciphertext, payload_ciphertext, attempt_count
		FROM claimed
		WHERE status = 'processing'
		ORDER BY created_at, id
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	tasks := make([]EmailTask, 0, limit)
	for rows.Next() {
		var task EmailTask
		if err := rows.Scan(&task.ID, &task.RecipientCiphertext, &task.PayloadCiphertext, &task.Attempt); err != nil {
			return nil, err
		}
		tasks = append(tasks, task)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return tasks, nil
}

func (r *PostgresRepository) MarkEmailSent(ctx context.Context, id uuid.UUID, attempt int) error {
	_, err := r.pool.Exec(ctx, `UPDATE email_outbox SET status = 'sent', last_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status = 'processing' AND attempt_count = $2`, id, attempt)
	return err
}

func (r *PostgresRepository) MarkEmailFailed(ctx context.Context, id uuid.UUID, attempt int, message string) error {
	if len(message) > 500 {
		message = message[:500]
	}
	_, err := r.pool.Exec(ctx, `
		UPDATE email_outbox
		SET status = CASE WHEN attempt_count >= max_attempts THEN 'abandoned' ELSE 'failed' END,
		    last_error = $2,
		    available_at = CURRENT_TIMESTAMP + (INTERVAL '30 seconds' * LEAST(GREATEST(attempt_count, 1), 10)),
		    updated_at = CURRENT_TIMESTAMP
		WHERE id = $1 AND status = 'processing' AND attempt_count = $3
	`, id, message, attempt)
	return err
}

func (r *PostgresRepository) ClaimInquiryNotifications(ctx context.Context, limit int) ([]InquiryNotificationTask, error) {
	if limit < 1 || limit > 100 {
		limit = 20
	}
	rows, err := r.pool.Query(ctx, `
		WITH due AS (
			SELECT i.id
			FROM willingness_inquiries i
			WHERE ((i.notification_status IN ('pending', 'failed') AND i.notification_available_at <= CURRENT_TIMESTAMP)
			   OR (i.notification_status = 'processing' AND i.updated_at < CURRENT_TIMESTAMP - INTERVAL '5 minutes'))
			  AND NOT EXISTS (SELECT 1 FROM willingness_response_events e WHERE e.inquiry_id = i.id)
			ORDER BY i.created_at, i.id
			LIMIT $1
			FOR UPDATE OF i SKIP LOCKED
		), claimed AS (
			UPDATE willingness_inquiries i
			SET notification_status = CASE WHEN notification_attempt_count >= notification_max_attempts
			                               THEN 'abandoned' ELSE 'processing' END,
			    notification_error = CASE WHEN notification_attempt_count >= notification_max_attempts
			                              THEN COALESCE(notification_error, 'inquiry notification retry limit reached')
			                              ELSE notification_error END,
			    notification_attempt_count = CASE WHEN notification_attempt_count < notification_max_attempts
			                                      THEN notification_attempt_count + 1 ELSE notification_attempt_count END,
			    updated_at = CURRENT_TIMESTAMP
			FROM due
			WHERE i.id = due.id
			RETURNING i.id, application_id, inquiry_round, response_deadline, created_at, notification_status, notification_attempt_count
		)
		SELECT c.id, a.account_id, c.application_id, c.inquiry_round, c.response_deadline, c.notification_attempt_count
		FROM claimed c
		JOIN applications a ON a.id = c.application_id
		WHERE c.notification_status = 'processing'
		ORDER BY c.created_at, c.id
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	tasks := make([]InquiryNotificationTask, 0, limit)
	for rows.Next() {
		var task InquiryNotificationTask
		if err := rows.Scan(&task.ID, &task.AccountID, &task.ApplicationID, &task.InquiryRound, &task.ResponseDeadline, &task.Attempt); err != nil {
			return nil, err
		}
		tasks = append(tasks, task)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return tasks, nil
}

func (r *PostgresRepository) MarkInquiryNotificationEnqueued(ctx context.Context, id uuid.UUID, attempt int) error {
	_, err := r.pool.Exec(ctx, `UPDATE willingness_inquiries SET notification_status = 'enqueued', notification_enqueued_at = CURRENT_TIMESTAMP, notification_error = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND notification_status = 'processing' AND notification_attempt_count = $2`, id, attempt)
	return err
}

func (r *PostgresRepository) MarkInquiryNotificationFailed(ctx context.Context, id uuid.UUID, attempt int, message string) error {
	if len(message) > 500 {
		message = message[:500]
	}
	_, err := r.pool.Exec(ctx, `
		UPDATE willingness_inquiries
		SET notification_status = CASE WHEN notification_attempt_count >= notification_max_attempts THEN 'abandoned' ELSE 'failed' END,
		    notification_error = $2,
		    notification_available_at = CURRENT_TIMESTAMP + (INTERVAL '30 seconds' * LEAST(GREATEST(notification_attempt_count, 1), 10)),
		    updated_at = CURRENT_TIMESTAMP
		WHERE id = $1 AND notification_status = 'processing' AND notification_attempt_count = $3
	`, id, message, attempt)
	return err
}

func mapNotificationError(err error) error {
	if err == nil {
		return nil
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return ErrConflict
	}
	return fmt.Errorf("notification database operation: %w", err)
}
