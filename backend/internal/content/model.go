package content

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"sta-backend/internal/pagination"
)

var (
	ErrNotFound      = errors.New("content resource not found")
	ErrForbidden     = errors.New("content access forbidden")
	ErrConflict      = errors.New("content conflict")
	ErrInvalidStatus = errors.New("content status transition is invalid")
	ErrAdminRequired = errors.New("administrator role is required")
)

type Space struct {
	ID           uuid.UUID `json:"id"`
	SpaceType    string    `json:"space_type"`
	DisplayName  string    `json:"display_name"`
	AcademicYear *int      `json:"academic_year,omitempty"`
	SchoolCode   string    `json:"school_code,omitempty"`
	ProgramCode  string    `json:"program_code,omitempty"`
	Joined       bool      `json:"joined"`
}

type Thread struct {
	ID        uuid.UUID `json:"id"`
	SpaceID   uuid.UUID `json:"space_id"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
	Locked    bool      `json:"locked,omitempty"`
}

// AdminThread is a moderation-only view of a thread: every public Thread
// field plus the poster's identity and current status, neither of which the
// public API exposes (forum_threads.account_id is recorded on every row
// precisely so moderators can trace authorship; ordinary readers never see
// it). Returned only from the admin forum endpoints, behind requireAdmin.
type AdminThread struct {
	ID             uuid.UUID `json:"id"`
	SpaceID        uuid.UUID `json:"space_id"`
	Title          string    `json:"title"`
	Status         string    `json:"status"`
	AccountID      uuid.UUID `json:"account_id"`
	AuthorUsername string    `json:"author_username"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

// AdminPost mirrors AdminThread for a single post/reply.
type AdminPost struct {
	ID                 uuid.UUID  `json:"id"`
	ThreadID           uuid.UUID  `json:"thread_id"`
	Body               string     `json:"body"`
	QuotedExperienceID *uuid.UUID `json:"quoted_experience_id,omitempty"`
	Status             string     `json:"status"`
	AccountID          uuid.UUID  `json:"account_id"`
	AuthorUsername     string     `json:"author_username"`
	CreatedAt          time.Time  `json:"created_at"`
}

// Thread status values a moderator may set via SetThreadStatus.
// ThreadStatusArchived is for content kept as evidence (e.g. a possible
// legal matter) rather than ordinary moderation — same public invisibility
// as ThreadStatusRemoved, just a different admin-facing intent/label.
const (
	ThreadStatusPublished = "published"
	ThreadStatusLocked    = "locked"
	ThreadStatusRemoved   = "removed"
	ThreadStatusArchived  = "archived"
)

// Post status values a moderator may set via SetPostStatus. See
// ThreadStatusArchived for what PostStatusArchived means.
const (
	PostStatusPublished = "published"
	PostStatusRemoved   = "removed"
	PostStatusArchived  = "archived"
)

type Post struct {
	ID                 uuid.UUID       `json:"id"`
	ThreadID           uuid.UUID       `json:"thread_id"`
	Body               string          `json:"body"`
	QuotedExperienceID *uuid.UUID      `json:"quoted_experience_id,omitempty"`
	CreatedAt          time.Time       `json:"created_at"`
	Reactions          []ReactionTally `json:"reactions,omitempty"`
	ReplyToPostID      *uuid.UUID      `json:"reply_to_post_id,omitempty"`
	ReplyExcerpt       *string         `json:"reply_excerpt,omitempty"`
	Mine               bool            `json:"mine,omitempty"`
	Edited             bool            `json:"edited,omitempty"`
	Opening            bool            `json:"opening,omitempty"`
}

// MentionSuggestion is a safe-to-mention account shown in the forum composer.
// Private profiles and the requesting account are excluded by the repository.
type MentionSuggestion struct {
	Username    string `json:"username"`
	DisplayName string `json:"display_name"`
}

// ReactionTally is one emoji's count on a post or experience, with whether the
// caller reacted with it.
type ReactionTally struct {
	Emoji string `json:"emoji"`
	Count int    `json:"count"`
	Mine  bool   `json:"mine"`
}

// Reaction target types stored in content_reactions.target_type.
const (
	ReactionTargetPost       = "forum_post"
	ReactionTargetExperience = "experience"
	maxReactionLength        = 32
)

var ErrInvalidReaction = errors.New("invalid reaction")

// NormalizeReaction trims and bounds an emoji / :shortcode: token.
func NormalizeReaction(raw string) (string, error) {
	token := strings.TrimSpace(raw)
	if token == "" || len(token) > maxReactionLength {
		return "", ErrInvalidReaction
	}
	for _, r := range token {
		if r < 0x20 || r == 0x7f {
			return "", ErrInvalidReaction
		}
	}
	return token, nil
}

type Experience struct {
	ID                uuid.UUID           `json:"id"`
	AuthorType        string              `json:"author_type"`
	AdmissionOutcome  string              `json:"admission_outcome"`
	Visibility        string              `json:"visibility"`
	CurrentRevisionID uuid.UUID           `json:"current_revision_id"`
	Title             string              `json:"title"`
	Body              string              `json:"body"`
	RevisionNumber    int                 `json:"revision_number"`
	CreatedAt         time.Time           `json:"created_at"`
	UpdatedAt         time.Time           `json:"updated_at"`
	Tags              []string            `json:"tags"`
	Summary           string              `json:"summary"`
	Thumbnail         ExperienceThumbnail `json:"thumbnail"`
	Reactions         []ReactionTally     `json:"reactions,omitempty"`
}

// AdminExperienceRevision is the moderation view of one submitted article
// revision. It includes the private body and author identity, so it is only
// returned by the MFA-protected admin API.
type AdminExperienceRevision struct {
	ID               uuid.UUID           `json:"id"`
	ExperienceID     uuid.UUID           `json:"experience_id"`
	AccountID        uuid.UUID           `json:"account_id"`
	AuthorUsername   string              `json:"author_username"`
	Visibility       string              `json:"visibility"`
	ReviewStatus     string              `json:"review_status"`
	RejectionReason  string              `json:"rejection_reason,omitempty"`
	Title            string              `json:"title"`
	BodyPreview      string              `json:"body_preview,omitempty"`
	Body             string              `json:"body,omitempty"`
	AuthorType       string              `json:"author_type"`
	AdmissionOutcome string              `json:"admission_outcome"`
	RevisionNumber   int                 `json:"revision_number"`
	Tags             []string            `json:"tags"`
	Summary          string              `json:"summary"`
	Thumbnail        ExperienceThumbnail `json:"thumbnail"`
	CreatedAt        time.Time           `json:"created_at"`
	UpdatedAt        time.Time           `json:"updated_at"`
}

type CreateExperienceInput struct {
	Title            string               `json:"title"`
	Body             string               `json:"body"`
	AuthorType       string               `json:"author_type"`
	AdmissionOutcome string               `json:"admission_outcome"`
	Tags             []string             `json:"tags"`
	Summary          string               `json:"summary"`
	Thumbnail        *ExperienceThumbnail `json:"thumbnail"`
}

type CreateRevisionInput struct {
	Title            string               `json:"title"`
	Body             string               `json:"body"`
	AuthorType       string               `json:"author_type"`
	AdmissionOutcome string               `json:"admission_outcome"`
	Tags             []string             `json:"tags"`
	Summary          string               `json:"summary"`
	Thumbnail        *ExperienceThumbnail `json:"thumbnail"`
}

// Thumbnail sources stored in experience_revisions.thumbnail_source.
const (
	ThumbnailSourceBody   = "body"
	ThumbnailSourceUpload = "upload"
	ThumbnailSourceNone   = "none"

	experienceSummaryMaxRunes = 500
	// MaxThumbnailBytes bounds an uploaded article thumbnail.
	MaxThumbnailBytes = 5 << 20
	// ThumbnailPathPrefix is the public API path that serves an uploaded
	// thumbnail; the id after it is experience_thumbnails.id.
	ThumbnailPathPrefix = "/api/v1/experience-thumbnails/"
)

var (
	ErrInvalidSummary   = errors.New("experience summary is invalid")
	ErrInvalidThumbnail = errors.New("experience thumbnail is invalid")
)

// ExperienceThumbnail is the card picture choice of an article: the first
// image of the body, an uploaded image (URL is the public API path), or none.
type ExperienceThumbnail struct {
	Source string `json:"source"`
	URL    string `json:"url,omitempty"`
}

// ThumbnailURL is the relative API path serving an uploaded thumbnail.
func ThumbnailURL(id uuid.UUID) string {
	return ThumbnailPathPrefix + id.String()
}

// ThumbnailFromColumns builds the response value from the stored source and
// the id of the attached upload (nil unless source is upload).
func ThumbnailFromColumns(source string, uploadID *uuid.UUID) ExperienceThumbnail {
	switch source {
	case ThumbnailSourceUpload:
		if uploadID == nil {
			return ExperienceThumbnail{Source: ThumbnailSourceNone}
		}
		return ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(*uploadID)}
	case ThumbnailSourceNone:
		return ExperienceThumbnail{Source: ThumbnailSourceNone}
	default:
		return ExperienceThumbnail{Source: ThumbnailSourceBody}
	}
}

// ThumbnailIDFromURL extracts the upload id from a URL returned by the
// thumbnail upload endpoint. An absolute URL is accepted as long as its path
// is the thumbnail path; ownership is checked by the repository.
func ThumbnailIDFromURL(raw string) (uuid.UUID, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > 2048 {
		return uuid.Nil, ErrInvalidThumbnail
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return uuid.Nil, ErrInvalidThumbnail
	}
	rest, ok := strings.CutPrefix(parsed.Path, ThumbnailPathPrefix)
	if !ok {
		return uuid.Nil, ErrInvalidThumbnail
	}
	id, err := uuid.Parse(rest)
	if err != nil || id == uuid.Nil || id.String() != strings.ToLower(rest) {
		return uuid.Nil, ErrInvalidThumbnail
	}
	return id, nil
}

// normalizeExperienceExtras trims and bounds the summary and validates the
// thumbnail choice. A missing thumbnail means the body's first image.
func normalizeExperienceExtras(summary *string, thumbnail **ExperienceThumbnail) error {
	*summary = strings.TrimSpace(*summary)
	if !utf8.ValidString(*summary) || utf8.RuneCountInString(*summary) > experienceSummaryMaxRunes {
		return ErrInvalidSummary
	}
	for _, r := range *summary {
		if unicode.IsControl(r) && r != '\n' && r != '\r' && r != '\t' {
			return ErrInvalidSummary
		}
	}
	if *thumbnail == nil {
		*thumbnail = &ExperienceThumbnail{Source: ThumbnailSourceBody}
		return nil
	}
	choice := *thumbnail
	switch choice.Source {
	case ThumbnailSourceBody, ThumbnailSourceNone:
		if choice.URL != "" {
			return ErrInvalidThumbnail
		}
	case ThumbnailSourceUpload:
		id, err := ThumbnailIDFromURL(choice.URL)
		if err != nil {
			return err
		}
		choice.URL = ThumbnailURL(id)
	default:
		return ErrInvalidThumbnail
	}
	return nil
}

const experienceTagLimit = 8

func normalizeExperienceTags(tags *[]string) error {
	if len(*tags) > experienceTagLimit {
		return ErrInvalidStatus
	}
	seen := make(map[string]struct{}, len(*tags))
	cleaned := make([]string, 0, len(*tags))
	for _, raw := range *tags {
		tag := strings.ToLower(strings.TrimSpace(raw))
		tag = strings.TrimLeft(tag, "#")
		tag = strings.TrimSpace(tag)
		if tag == "" {
			continue
		}
		if len([]rune(tag)) > 32 {
			return ErrInvalidStatus
		}
		for _, r := range tag {
			if unicode.IsControl(r) {
				return ErrInvalidStatus
			}
		}
		if _, ok := seen[tag]; ok {
			continue
		}
		seen[tag] = struct{}{}
		cleaned = append(cleaned, tag)
	}
	if len(cleaned) > experienceTagLimit {
		return ErrInvalidStatus
	}
	*tags = cleaned
	return nil
}

type ReviewInput struct {
	Approved bool   `json:"approved"`
	Reason   string `json:"reason"`
}

type Repository interface {
	ListSpaces(context.Context, *uuid.UUID) ([]Space, error)
	JoinSpace(context.Context, uuid.UUID, uuid.UUID) error
	LeaveSpace(context.Context, uuid.UUID, uuid.UUID) error
	ListThreads(context.Context, *uuid.UUID, uuid.UUID, int, pagination.Cursor) ([]Thread, string, error)
	ListPosts(context.Context, *uuid.UUID, uuid.UUID, int, pagination.Cursor) ([]Post, string, error)
	CreateThread(context.Context, uuid.UUID, uuid.UUID, string, string) (Thread, Post, error)
	CreatePost(context.Context, uuid.UUID, uuid.UUID, string, *uuid.UUID, *uuid.UUID) (Post, error)
	UpdateOwnPost(context.Context, uuid.UUID, uuid.UUID, string) error
	WithdrawOwnPost(context.Context, uuid.UUID, uuid.UUID) error
	CreateExperience(context.Context, uuid.UUID, CreateExperienceInput) (Experience, error)
	CreateRevision(context.Context, uuid.UUID, uuid.UUID, CreateRevisionInput) (Experience, error)
	SubmitRevision(context.Context, uuid.UUID, uuid.UUID) (Experience, error)
	UnpublishExperience(context.Context, uuid.UUID, uuid.UUID) error
	ListPublishedExperiences(context.Context, int, pagination.Cursor) ([]Experience, string, error)
	AdminListExperienceRevisions(context.Context, string, int, pagination.Cursor) ([]AdminExperienceRevision, string, error)
	AdminGetExperienceRevision(context.Context, uuid.UUID) (AdminExperienceRevision, error)
	GetExperience(context.Context, *uuid.UUID, uuid.UUID) (Experience, error)
	ReviewExperience(context.Context, uuid.UUID, uuid.UUID, ReviewInput) (Experience, error)
	SetReaction(ctx context.Context, targetType string, targetID, accountID uuid.UUID, emoji string) (bool, error)
	RemoveReaction(ctx context.Context, targetType string, targetID, accountID uuid.UUID, emoji string) error
	IsAdmin(context.Context, uuid.UUID) (bool, error)
	AdminListThreads(ctx context.Context, limit int, after pagination.Cursor) ([]AdminThread, string, error)
	AdminListPosts(ctx context.Context, threadID uuid.UUID) ([]AdminPost, error)
	SetThreadStatus(ctx context.Context, threadID uuid.UUID, status string) error
	SetPostStatus(ctx context.Context, postID uuid.UUID, status string) error
	CreateExperienceThumbnail(ctx context.Context, accountID uuid.UUID, storageKey, mimeType string, size int64, sha256Hex string) (uuid.UUID, error)
	// ExperienceThumbnailKey returns the storage key of a thumbnail the
	// viewer may see, or ErrNotFound.
	ExperienceThumbnailKey(ctx context.Context, viewer *uuid.UUID, thumbnailID uuid.UUID) (string, error)
}

func ValidateText(title, body string) error {
	if strings.TrimSpace(title) == "" || len(title) > 300 || strings.TrimSpace(body) == "" || len(body) > 500000 {
		return errors.New("text is invalid")
	}
	return nil
}
