// Package accountapplications handles account requests from people without a
// usable school email: they apply through the /apply web form with proof
// attachments, staff review the request in the account mail Forum, and
// approval creates the account. A cold email to account@mail.sta-tw.org
// is NOT an application — see internal/emailinquiries.
package accountapplications

import (
	"time"

	"github.com/google/uuid"
	"sta-backend/internal/mailintake"
)

// Attachment is one file pulled out of an application's proof attachments.
type Attachment = mailintake.Attachment

type Status string

const (
	StatusPending  Status = "pending"
	StatusApproved Status = "approved"
	StatusRejected Status = "rejected"
)

type Application struct {
	ID                    uuid.UUID  `json:"id"`
	RequestedUsername     string     `json:"requested_username"`
	Note                  string     `json:"note"`
	Status                Status     `json:"status"`
	CreatedAccountID      *uuid.UUID `json:"created_account_id,omitempty"`
	ActivationEmailQueued bool       `json:"-"`
	// ExistingUsername is set when approval reused an account that already
	// held the applicant's email instead of creating one.
	ExistingUsername  string `json:"-"`
	DiscordThreadID   string `json:"-"`
	TelegramChatID    *int64 `json:"-"`
	TelegramMessageID *int64 `json:"-"`
	// TelegramHeaderText is the static part of the Telegram card (寄件人/
	// 內容/附件 etc.), rendered once at creation. An edit rebuilds the full
	// card as this plus the running transcript, instead of re-deriving
	// document presign links or the notification template each time.
	TelegramHeaderText string    `json:"-"`
	CreatedAt          time.Time `json:"created_at"`
}

// Message is one entry in an application's back-and-forth correspondence —
// see account_application_messages. Direction is "inbound" or "outbound".
// Actor identifies the sender for inbound messages or the staff member for
// outbound replies. It is empty for a system-generated email such as a
// rejection notice.
type Message struct {
	Direction      string    `json:"direction"`
	Body           string    `json:"body"`
	Actor          string    `json:"actor"`
	ActorDiscordID string    `json:"actor_discord_id,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
}

type Document struct {
	ID          uuid.UUID `json:"id"`
	Filename    string    `json:"filename"`
	ContentType string    `json:"content_type"`
	SizeBytes   int64     `json:"size_bytes"`
	CreatedAt   time.Time `json:"created_at"`
}

// StagedDocument is a document already scanned and staged locally, ready to
// be uploaded to object storage and attached to an application.
type StagedDocument struct {
	LocalPath   string
	Filename    string
	ContentType string
	SizeBytes   int64
	SHA256Hex   string
}
