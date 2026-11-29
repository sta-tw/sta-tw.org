package notifications

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"sta-backend/internal/auth"
	"sta-backend/internal/email"
	"sta-backend/internal/events"
)

// Notifier delivers one user-facing notification according to the
// recipient's preferences. It reports whether the kind is enabled for an
// active recipient (true also when the dedup key was already delivered).
type Notifier interface {
	Notify(ctx context.Context, accountID uuid.UUID, kind, dedupKey, title, body, link string) (bool, error)
}

// Querier is satisfied by *pgxpool.Pool and pgx.Tx, so a notification can be
// written inside a caller's transaction.
type Querier interface {
	Exec(ctx context.Context, sql string, arguments ...any) (pgconn.CommandTag, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Dispatcher writes the in-app row, the email outbox row, and the Discord DM
// outbox row for a notification. Live SSE delivery uses pg_notify on the same
// connection, so inside a transaction it fires only after commit.
type Dispatcher struct {
	cipher        *auth.FieldCipher
	publicBaseURL string
	discordDM     bool
}

func NewDispatcher(cipher *auth.FieldCipher, publicBaseURL string) (*Dispatcher, error) {
	if cipher == nil {
		return nil, errors.New("notification dispatcher cipher is missing")
	}
	return &Dispatcher{cipher: cipher, publicBaseURL: strings.TrimRight(strings.TrimSpace(publicBaseURL), "/")}, nil
}

// EnableDiscordDM turns on the Discord DM channel. Leave it off when no bot
// token is configured so rows are never queued for a worker that cannot send.
func (d *Dispatcher) EnableDiscordDM(enabled bool) { d.discordDM = enabled }

const (
	maxNotificationLinkLength = 500
	maxDiscordMessageRunes    = 1900
)

// ValidLink accepts an empty link or a same-site relative path.
func ValidLink(link string) bool {
	if link == "" {
		return true
	}
	return strings.HasPrefix(link, "/") && !strings.HasPrefix(link, "//") && len(link) <= maxNotificationLinkLength && !strings.ContainsAny(link, "\r\n\\")
}

type deliveryState struct {
	active          bool
	emailCiphertext []byte
	discordLinked   bool
	preferences     Preferences
}

func loadDeliveryState(ctx context.Context, q Querier, accountID uuid.UUID) (deliveryState, error) {
	var state deliveryState
	var status string
	var emailEnabled, discordEnabled *bool
	var kinds []byte
	err := q.QueryRow(ctx, `
		SELECT a.account_status, a.email_ciphertext, np.email_enabled, np.discord_enabled, np.kinds,
			EXISTS (SELECT 1 FROM account_discord_links l WHERE l.account_id = a.id)
		FROM accounts a
		LEFT JOIN notification_preferences np ON np.account_id = a.id
		WHERE a.id = $1
	`, accountID).Scan(&status, &state.emailCiphertext, &emailEnabled, &discordEnabled, &kinds, &state.discordLinked)
	if errors.Is(err, pgx.ErrNoRows) {
		return deliveryState{}, nil
	}
	if err != nil {
		return deliveryState{}, err
	}
	state.active = status == "active"
	state.preferences = DefaultPreferences()
	if emailEnabled != nil {
		state.preferences.EmailEnabled = *emailEnabled
	}
	if discordEnabled != nil {
		state.preferences.DiscordEnabled = *discordEnabled
	}
	if kinds != nil {
		state.preferences.Kinds = DecodeStoredKinds(kinds)
	}
	return state, nil
}

// Notify writes through q. kind must be a preference kind; a disabled kind or
// an inactive recipient is skipped without error.
func (d *Dispatcher) Notify(ctx context.Context, q Querier, accountID uuid.UUID, kind, dedupKey, title, body, link string) (bool, error) {
	if !IsPreferenceKind(kind) || strings.TrimSpace(dedupKey) == "" || len(dedupKey) > 200 ||
		strings.TrimSpace(title) == "" || strings.TrimSpace(body) == "" || !ValidLink(link) {
		return false, errors.New("notification data is invalid")
	}
	state, err := loadDeliveryState(ctx, q, accountID)
	if err != nil {
		return false, mapNotificationError(err)
	}
	if !state.active || !state.preferences.KindEnabled(kind) {
		return false, nil
	}
	titleCiphertext, err := d.cipher.Seal(title)
	if err != nil {
		return false, err
	}
	bodyCiphertext, err := d.cipher.Seal(body)
	if err != nil {
		return false, err
	}
	var linkCiphertext []byte
	if link != "" {
		if linkCiphertext, err = d.cipher.Seal(link); err != nil {
			return false, err
		}
	}
	var idText string
	var createdAt time.Time
	err = q.QueryRow(ctx, `
		INSERT INTO notifications (account_id, kind, dedup_key, title_ciphertext, body_ciphertext, link_ciphertext)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (account_id, dedup_key) DO NOTHING
		RETURNING id::text, created_at
	`, accountID, kind, dedupKey, titleCiphertext, bodyCiphertext, linkCiphertext).Scan(&idText, &createdAt)
	created := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, mapNotificationError(err)
	}
	if created {
		if err := publishCreated(ctx, q, accountID, idText, kind, createdAt); err != nil {
			return false, err
		}
	}
	// The outbox rows are deduplicated independently, so a retry after a
	// partial failure still queues whatever channel is missing.
	if state.preferences.EmailEnabled && len(state.emailCiphertext) > 0 {
		text := body
		url := d.absoluteLink(link)
		if url != "" {
			text += "\n\n查看連結：" + url
		}
		htmlBody := email.NotificationEmail(d.logoURL(), title, body, url)
		if err := insertEmailOutbox(ctx, q, d.cipher, &accountID, state.emailCiphertext, dedupKey, title, text, htmlBody, 8); err != nil {
			return false, err
		}
	}
	if d.discordDM && state.preferences.DiscordEnabled && state.discordLinked {
		if err := d.enqueueDiscordDM(ctx, q, accountID, kind, dedupKey, title, body, link); err != nil {
			return false, err
		}
	}
	return true, nil
}

func (d *Dispatcher) logoURL() string {
	if d.publicBaseURL == "" {
		return ""
	}
	return d.publicBaseURL + "/logo.svg"
}

func (d *Dispatcher) absoluteLink(link string) string {
	if link == "" {
		return ""
	}
	return d.publicBaseURL + link
}

// DiscordDMPayload is the encrypted body of a discord_dm_outbox row.
type DiscordDMPayload struct {
	Content string `json:"content"`
}

// DiscordMessageContent formats a notification as one Discord message within
// Discord's 2000-character limit.
func DiscordMessageContent(title, body, url string) string {
	content := "**" + strings.TrimSpace(title) + "**\n" + strings.TrimSpace(body)
	if url != "" {
		content += "\n" + url
	}
	if utf8.RuneCountInString(content) > maxDiscordMessageRunes {
		runes := []rune(content)
		content = string(runes[:maxDiscordMessageRunes-1]) + "…"
	}
	return content
}

func (d *Dispatcher) enqueueDiscordDM(ctx context.Context, q Querier, accountID uuid.UUID, kind, dedupKey, title, body, link string) error {
	payload, err := json.Marshal(DiscordDMPayload{Content: DiscordMessageContent(title, body, d.absoluteLink(link))})
	if err != nil {
		return err
	}
	payloadCiphertext, err := d.cipher.Seal(string(payload))
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `
		INSERT INTO discord_dm_outbox (account_id, kind, dedup_key, payload_ciphertext)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (account_id, dedup_key) DO NOTHING
	`, accountID, kind, dedupKey, payloadCiphertext)
	return mapNotificationError(err)
}

func insertEmailOutbox(ctx context.Context, q Querier, cipher *auth.FieldCipher, accountID *uuid.UUID, recipientCiphertext []byte, dedupKey, subject, text, html string, maxAttempts int) error {
	if len(recipientCiphertext) == 0 || strings.TrimSpace(dedupKey) == "" || strings.TrimSpace(subject) == "" || strings.TrimSpace(text) == "" {
		return errors.New("email notification data is invalid")
	}
	payload, err := json.Marshal(EmailPayload{Subject: subject, Text: text, HTML: html})
	if err != nil {
		return err
	}
	payloadCiphertext, err := cipher.Seal(string(payload))
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `
		INSERT INTO email_outbox (account_id, notification_id, dedup_key, recipient_ciphertext, payload_ciphertext, max_attempts)
		VALUES ($1, NULL, $2, $3, $4, $5)
		ON CONFLICT DO NOTHING
	`, accountID, dedupKey, recipientCiphertext, payloadCiphertext, maxAttempts)
	return mapNotificationError(err)
}

func publishCreated(ctx context.Context, q Querier, accountID uuid.UUID, id, kind string, createdAt time.Time) error {
	data, err := json.Marshal(map[string]any{"id": id, "kind": kind, "created_at": createdAt})
	if err != nil {
		return err
	}
	payload, err := json.Marshal(events.Event{Topic: "notifications:" + accountID.String(), Kind: "notification.created", Data: data})
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `SELECT pg_notify($1, $2)`, events.Channel, string(payload))
	return err
}
