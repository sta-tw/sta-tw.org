// Package portfolios implements portfolio v2 (備審 v2): one portfolio per
// 校系 holding several named PDFs, shared privately, with other verified
// applicants who share theirs (exchange), or publicly, after admin review.
package portfolios

import (
	"errors"
	"fmt"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
)

const (
	VisibilityPrivate        = "private"
	VisibilityExchange       = "exchange"
	VisibilityPublic         = "public"
	VisibilityPublicExchange = "public_exchange"

	StatusDraft         = "draft"
	StatusPendingReview = "pending_review"
	StatusApproved      = "approved"
	StatusRejected      = "rejected"

	MaxItems                = 10
	MaxItemNameLength       = 25
	MaxNameLength           = 100
	MaxFileBytes      int64 = 20 << 20
	MaxReasonLength         = 2000
	MaxBrowseResults        = 100
	MaxQueryLength          = 200
	MaxQueryTerms           = 10
	PDFContentType          = "application/pdf"
	fileFieldPrefix         = "file:"
)

var (
	ErrNotFound      = errors.New("portfolio not found")
	ErrInvalidState  = errors.New("portfolio state transition is invalid")
	ErrValidation    = errors.New("portfolio data is invalid")
	ErrOwnPortfolio  = errors.New("cannot like own portfolio")
	ErrInvalidQuery  = errors.New("portfolio query is invalid")
	ErrNotAdmin      = errors.New("administrator permission is required")
	errInvalidUpload = errors.New("file is not an allowed PDF")
)

type Item struct {
	ID            uuid.UUID `json:"id"`
	Name          string    `json:"name"`
	FileName      string    `json:"file_name"`
	FileSizeBytes int64     `json:"file_size_bytes"`
	UpdatedAt     time.Time `json:"updated_at"`
}

type Portfolio struct {
	ID              uuid.UUID `json:"id"`
	AcademicYear    int       `json:"academic_year"`
	SchoolName      string    `json:"school_name"`
	ProgramName     string    `json:"program_name"`
	Visibility      string    `json:"visibility"`
	ReviewStatus    string    `json:"review_status"`
	RejectionReason *string   `json:"rejection_reason,omitempty"`
	Items           []Item    `json:"items"`
	AuthorUsername  string    `json:"author_username"`
	AuthorName      string    `json:"author_name"`
	// AuthorProfileSlug is the author's custom profile URL segment, if set;
	// public profiles are only addressable by that slug.
	AuthorProfileSlug *string   `json:"author_profile_slug,omitempty"`
	LikeCount         int64     `json:"like_count"`
	Liked             bool      `json:"liked"`
	Saved             bool      `json:"saved"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`

	AccountID uuid.UUID `json:"-"`
}

// Access is the minimum a visibility decision needs about one portfolio.
type Access struct {
	PortfolioID    uuid.UUID
	OwnerAccountID uuid.UUID
	AcademicYear   int
	Visibility     string
	ReviewStatus   string
	AuthorActive   bool
}

// ItemFile is one stored PDF of an item, as kept by the repository.
type ItemFile struct {
	ItemID      uuid.UUID
	PortfolioID uuid.UUID
	StorageKey  string
	Access      Access
}

type ItemInput struct {
	ID   *uuid.UUID `json:"id,omitempty"`
	Name string     `json:"name"`
}

type SaveInput struct {
	AcademicYear int         `json:"academic_year"`
	SchoolName   string      `json:"school_name"`
	ProgramName  string      `json:"program_name"`
	Visibility   string      `json:"visibility"`
	Items        []ItemInput `json:"items"`
}

type ReviewInput struct {
	Approved bool   `json:"approved"`
	Reason   string `json:"reason"`
}

type AdminQuery struct {
	Status string
	Limit  int
	Offset int
}

// UploadedFile is a PDF already written to object storage for this save.
type UploadedFile struct {
	StorageKey       string
	OriginalFileName string
	SizeBytes        int64
	SHA256Hex        string
}

// ItemWrite is one item of a save, in final order.
type ItemWrite struct {
	ID       uuid.UUID
	Existing bool
	Name     string
	File     *UploadedFile
}

type SaveData struct {
	AcademicYear int
	SchoolName   string
	ProgramName  string
	Visibility   string
	Items        []ItemWrite
}

// PlannedItem maps one input item to its final ID and, when a file part was
// sent for it, the index of that part.
type PlannedItem struct {
	ID        uuid.UUID
	Existing  bool
	Name      string
	FileIndex int
}

func isVerifiedIdentity(identityStatus string) bool {
	return identityStatus == "student" || identityStatus == "senior"
}

// NormalizeSaveInput trims and validates the JSON part of a save.
func NormalizeSaveInput(input SaveInput) (SaveInput, error) {
	input.SchoolName = strings.TrimSpace(input.SchoolName)
	input.ProgramName = strings.TrimSpace(input.ProgramName)
	if input.AcademicYear < 100 || input.AcademicYear > 999 {
		return SaveInput{}, ErrValidation
	}
	if !validText(input.SchoolName, MaxNameLength) || !validText(input.ProgramName, MaxNameLength) {
		return SaveInput{}, ErrValidation
	}
	switch input.Visibility {
	case VisibilityPrivate, VisibilityExchange, VisibilityPublic, VisibilityPublicExchange:
	default:
		return SaveInput{}, ErrValidation
	}
	if len(input.Items) < 1 || len(input.Items) > MaxItems {
		return SaveInput{}, ErrValidation
	}
	items := make([]ItemInput, len(input.Items))
	for index, item := range input.Items {
		item.Name = strings.TrimSpace(item.Name)
		if !validText(item.Name, MaxItemNameLength) {
			return SaveInput{}, ErrValidation
		}
		if item.ID != nil && *item.ID == uuid.Nil {
			return SaveInput{}, ErrValidation
		}
		items[index] = item
	}
	input.Items = items
	return input, nil
}

func validText(value string, maxRunes int) bool {
	if value == "" || !utf8.ValidString(value) || utf8.RuneCountInString(value) > maxRunes {
		return false
	}
	for _, character := range value {
		if unicode.IsControl(character) {
			return false
		}
	}
	return true
}

// ParseFileField returns the item index of a `file:{index}` multipart field.
func ParseFileField(field string) (int, bool) {
	raw, ok := strings.CutPrefix(field, fileFieldPrefix)
	if !ok || raw == "" || len(raw) > 2 || (len(raw) > 1 && raw[0] == '0') {
		return 0, false
	}
	index, err := strconv.Atoi(raw)
	if err != nil || index < 0 || index >= MaxItems {
		return 0, false
	}
	return index, true
}

// PlanItems checks the requested items against the portfolio's current items
// and the uploaded file parts. Kept items must reference a current item, new
// items need a file, and every file part must belong to an item.
func PlanItems(items []ItemInput, existing map[uuid.UUID]bool, files map[int]bool, newID func() uuid.UUID) ([]PlannedItem, error) {
	for index := range files {
		if index < 0 || index >= len(items) {
			return nil, ErrValidation
		}
	}
	seen := make(map[uuid.UUID]bool, len(items))
	planned := make([]PlannedItem, 0, len(items))
	for index, item := range items {
		plan := PlannedItem{Name: item.Name, FileIndex: -1}
		if files[index] {
			plan.FileIndex = index
		}
		if item.ID != nil {
			if !existing[*item.ID] || seen[*item.ID] {
				return nil, ErrValidation
			}
			seen[*item.ID] = true
			plan.ID = *item.ID
			plan.Existing = true
		} else {
			if plan.FileIndex < 0 {
				return nil, ErrValidation
			}
			plan.ID = newID()
		}
		planned = append(planned, plan)
	}
	return planned, nil
}

// CheckPDFUpload validates what is known about a file part before staging it:
// a .pdf name and a declared type that does not contradict it. Some browsers
// send an empty or generic type for PDFs, so those are accepted; the `%PDF-`
// signature is still checked after staging.
func CheckPDFUpload(fileName, declaredContentType string) error {
	if strings.ToLower(filepath.Ext(strings.TrimSpace(fileName))) != ".pdf" {
		return errInvalidUpload
	}
	declared := strings.ToLower(strings.TrimSpace(strings.Split(declaredContentType, ";")[0]))
	if declared != PDFContentType && declared != "" && declared != "application/octet-stream" {
		return errInvalidUpload
	}
	return nil
}

// HasPDFSignature reports whether a file starts with the PDF magic bytes.
func HasPDFSignature(header []byte) bool {
	return len(header) >= 5 && string(header[:5]) == "%PDF-"
}

// CanView decides whether a viewer may see a portfolio. Authors always see
// their own; everyone else only sees approved portfolios of active accounts,
// public ones freely and exchange ones when they are exchange-eligible.
func CanView(access Access, viewerID uuid.UUID, exchangeEligible bool) bool {
	if viewerID != uuid.Nil && access.OwnerAccountID == viewerID {
		return true
	}
	if access.ReviewStatus != StatusApproved || !access.AuthorActive {
		return false
	}
	switch access.Visibility {
	case VisibilityPublic, VisibilityPublicExchange:
		return true
	case VisibilityExchange:
		return exchangeEligible
	default:
		return false
	}
}

// SearchTerms splits a browse query into lower-cased terms, treating 臺 as 台.
func SearchTerms(q string) ([]string, error) {
	q = strings.TrimSpace(q)
	if utf8.RuneCountInString(q) > MaxQueryLength || !utf8.ValidString(q) {
		return nil, ErrInvalidQuery
	}
	terms := strings.Fields(NormalizeSearchText(q))
	if len(terms) > MaxQueryTerms {
		return nil, ErrInvalidQuery
	}
	return terms, nil
}

func NormalizeSearchText(value string) string {
	return strings.ReplaceAll(strings.ToLower(value), "臺", "台")
}

func ParseAdminQuery(status, limit, offset string) (AdminQuery, error) {
	query := AdminQuery{Status: strings.TrimSpace(status), Limit: 50}
	if query.Status == "" {
		query.Status = StatusPendingReview
	}
	switch query.Status {
	case StatusDraft, StatusPendingReview, StatusApproved, StatusRejected:
	default:
		return AdminQuery{}, ErrInvalidQuery
	}
	if raw := strings.TrimSpace(limit); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 1 || value > 100 {
			return AdminQuery{}, ErrInvalidQuery
		}
		query.Limit = value
	}
	if raw := strings.TrimSpace(offset); raw != "" {
		value, err := strconv.Atoi(raw)
		if err != nil || value < 0 || value > 100000 {
			return AdminQuery{}, ErrInvalidQuery
		}
		query.Offset = value
	}
	return query, nil
}

// NormalizeReview trims a review decision; a rejection needs a reason.
func NormalizeReview(input ReviewInput) (ReviewInput, error) {
	input.Reason = strings.TrimSpace(input.Reason)
	if utf8.RuneCountInString(input.Reason) > MaxReasonLength || !utf8.ValidString(input.Reason) {
		return ReviewInput{}, ErrValidation
	}
	if !input.Approved && input.Reason == "" {
		return ReviewInput{}, ErrValidation
	}
	if input.Approved {
		input.Reason = ""
	}
	return input, nil
}

func StorageKey(accountID, portfolioID, itemID, objectID uuid.UUID) string {
	return fmt.Sprintf("portfolios/%s/%s/%s/%s", accountID, portfolioID, itemID, objectID)
}
