package results

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const (
	CorrectionStatusPending  = "pending"
	CorrectionStatusApproved = "approved"
	CorrectionStatusRejected = "rejected"

	maxCorrectionReasonRunes = 500
	maxReviewReasonBytes     = 2000
)

type CorrectionInput struct {
	CandidateNumber string  `json:"candidate_number"`
	CandidateName   *string `json:"candidate_name"`
	Reason          string  `json:"reason"`
}

// NormalizeCorrectionReason trims and bounds the user-supplied reason.
func NormalizeCorrectionReason(value string) (string, error) {
	reason := strings.TrimSpace(value)
	if reason == "" || !utf8.ValidString(reason) || utf8.RuneCountInString(reason) > maxCorrectionReasonRunes {
		return "", ErrInvalidInput
	}
	return reason, nil
}

// NewCorrection carries the already encrypted/hashed request values; plain
// candidate numbers and names never reach the repository.
type NewCorrection struct {
	CandidateNumberCiphertext []byte
	CandidateNameCiphertext   []byte
	LookupHash                []byte
	Last4                     string
	Reason                    string
}

// Correction is the user-facing view of a correction request. It never
// carries the full candidate number or name.
type Correction struct {
	ID                   uuid.UUID  `json:"id"`
	Status               string     `json:"status"`
	CandidateNumberLast4 string     `json:"candidate_number_last4"`
	CandidateNameSet     bool       `json:"candidate_name_set"`
	Reason               string     `json:"reason"`
	ReviewReason         *string    `json:"review_reason,omitempty"`
	CreatedAt            time.Time  `json:"created_at"`
	ReviewedAt           *time.Time `json:"reviewed_at,omitempty"`
}

type AdminCorrectionQuery struct {
	Status string
	Limit  int
	Offset int
}

func (q AdminCorrectionQuery) Validate() error {
	switch q.Status {
	case CorrectionStatusPending, CorrectionStatusApproved, CorrectionStatusRejected:
	default:
		return ErrInvalidQuery
	}
	if q.Limit < 1 || q.Limit > 100 || q.Offset < 0 || q.Offset > 10000 {
		return ErrInvalidQuery
	}
	return nil
}

type CorrectionReviewInput struct {
	Approved bool   `json:"approved"`
	Reason   string `json:"reason"`
}

func (i CorrectionReviewInput) Validate() error {
	if len(i.Reason) > maxReviewReasonBytes || (!i.Approved && strings.TrimSpace(i.Reason) == "") {
		return ErrInvalidInput
	}
	return nil
}

// AdminCorrectionRecord is the repository row for administrators; the handler
// decrypts the ciphertexts into AdminCorrection.
type AdminCorrectionRecord struct {
	ID                        uuid.UUID
	Status                    string
	Username                  string
	AcademicYear              int
	SchoolName                string
	ProgramName               string
	ProgramIdentifier         string
	CurrentNumberCiphertext   []byte
	CurrentNameCiphertext     []byte
	RequestedNumberCiphertext []byte
	RequestedNameCiphertext   []byte
	Reason                    string
	ReviewReason              *string
	CreatedAt                 time.Time
	ReviewedAt                *time.Time
}

// AdminCorrection is returned only to administrators who passed MFA.
type AdminCorrection struct {
	ID                       uuid.UUID  `json:"id"`
	Status                   string     `json:"status"`
	Username                 string     `json:"username"`
	AcademicYear             int        `json:"academic_year"`
	SchoolName               string     `json:"school_name"`
	ProgramName              string     `json:"program_name"`
	ProgramIdentifier        string     `json:"program_identifier"`
	CurrentCandidateNumber   string     `json:"current_candidate_number"`
	CurrentCandidateName     *string    `json:"current_candidate_name,omitempty"`
	RequestedCandidateNumber string     `json:"requested_candidate_number"`
	RequestedCandidateName   *string    `json:"requested_candidate_name,omitempty"`
	Reason                   string     `json:"reason"`
	ReviewReason             *string    `json:"review_reason,omitempty"`
	CreatedAt                time.Time  `json:"created_at"`
	ReviewedAt               *time.Time `json:"reviewed_at,omitempty"`
}

type CorrectionRepository interface {
	IsAdmin(context.Context, uuid.UUID) (bool, error)
	CreateCorrection(context.Context, uuid.UUID, uuid.UUID, NewCorrection) (Correction, error)
	ListCorrections(context.Context, uuid.UUID, uuid.UUID) ([]Correction, error)
	ListAdminCorrections(context.Context, uuid.UUID, AdminCorrectionQuery) ([]AdminCorrectionRecord, error)
	ReviewCorrection(context.Context, uuid.UUID, uuid.UUID, CorrectionReviewInput) (AdminCorrectionRecord, error)
}

const correctionSelect = `
	SELECT c.id, c.status, c.candidate_number_last4, c.candidate_name_ciphertext IS NOT NULL,
	       c.reason, c.review_reason, c.created_at, c.reviewed_at
	FROM application_corrections c`

const adminCorrectionSelect = `
	SELECT c.id, c.status, ac.username, a.academic_year, s.school_name,
	       p.admission_program_name, p.program_identifier,
	       a.candidate_number_ciphertext, a.candidate_name_ciphertext,
	       c.candidate_number_ciphertext, c.candidate_name_ciphertext,
	       c.reason, c.review_reason, c.created_at, c.reviewed_at
	FROM application_corrections c
	JOIN applications a ON a.id = c.application_id
	JOIN accounts ac ON ac.id = c.account_id
	JOIN academic_programs p ON p.academic_year = a.academic_year
	  AND p.school_code = a.school_code AND p.program_code = a.program_code
	JOIN schools s ON s.school_code = a.school_code`

func scanCorrection(row resultRowScanner) (Correction, error) {
	var correction Correction
	err := row.Scan(&correction.ID, &correction.Status, &correction.CandidateNumberLast4, &correction.CandidateNameSet,
		&correction.Reason, &correction.ReviewReason, &correction.CreatedAt, &correction.ReviewedAt)
	return correction, err
}

func scanAdminCorrection(row resultRowScanner) (AdminCorrectionRecord, error) {
	var record AdminCorrectionRecord
	err := row.Scan(&record.ID, &record.Status, &record.Username, &record.AcademicYear, &record.SchoolName,
		&record.ProgramName, &record.ProgramIdentifier,
		&record.CurrentNumberCiphertext, &record.CurrentNameCiphertext,
		&record.RequestedNumberCiphertext, &record.RequestedNameCiphertext,
		&record.Reason, &record.ReviewReason, &record.CreatedAt, &record.ReviewedAt)
	return record, err
}

func (r *PostgresRepository) CreateCorrection(ctx context.Context, accountID, applicationID uuid.UUID, input NewCorrection) (Correction, error) {
	if len(input.CandidateNumberCiphertext) == 0 || len(input.LookupHash) == 0 || input.Last4 == "" {
		return Correction{}, ErrInvalidInput
	}
	reason, err := NormalizeCorrectionReason(input.Reason)
	if err != nil {
		return Correction{}, err
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Correction{}, fmt.Errorf("begin correction transaction: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var numberSet bool
	err = tx.QueryRow(ctx, `
		SELECT candidate_number_lookup_hash IS NOT NULL
		FROM applications
		WHERE id = $1 AND account_id = $2 AND status = 'confirmed'
		FOR UPDATE
	`, applicationID, accountID).Scan(&numberSet)
	if errors.Is(err, pgx.ErrNoRows) {
		return Correction{}, ErrNotFound
	}
	if err != nil {
		return Correction{}, fmt.Errorf("lock correction application: %w", err)
	}
	if !numberSet {
		return Correction{}, ErrCandidateNumberNotSet
	}
	var pending bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM application_corrections WHERE application_id = $1 AND status = 'pending')`, applicationID).Scan(&pending); err != nil {
		return Correction{}, fmt.Errorf("check pending correction: %w", err)
	}
	if pending {
		return Correction{}, ErrCorrectionPending
	}
	var correctionID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO application_corrections
			(application_id, account_id, candidate_number_ciphertext, candidate_number_lookup_hash,
			 candidate_number_last4, candidate_name_ciphertext, reason)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		RETURNING id
	`, applicationID, accountID, input.CandidateNumberCiphertext, input.LookupHash, input.Last4, input.CandidateNameCiphertext, reason).Scan(&correctionID)
	if err != nil {
		if errors.Is(mapResultError(err), ErrConflict) {
			return Correction{}, ErrCorrectionPending
		}
		return Correction{}, mapResultError(err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO audit_log (actor_account_id, action, entity_type, entity_key, after_data, reason)
		VALUES ($1, 'request_correction', 'application_correction', $2,
		        jsonb_build_object('application_id', $3::text, 'candidate_number_last4', $4::text, 'candidate_name_set', $5::boolean),
		        'user requested candidate number correction')
	`, accountID, correctionID.String(), applicationID.String(), input.Last4, len(input.CandidateNameCiphertext) > 0); err != nil {
		return Correction{}, fmt.Errorf("record correction request: %w", err)
	}
	correction, err := scanCorrection(tx.QueryRow(ctx, correctionSelect+` WHERE c.id = $1`, correctionID))
	if err != nil {
		return Correction{}, fmt.Errorf("load correction: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Correction{}, fmt.Errorf("commit correction transaction: %w", err)
	}
	return correction, nil
}

func (r *PostgresRepository) ListCorrections(ctx context.Context, accountID, applicationID uuid.UUID) ([]Correction, error) {
	var exists bool
	if err := r.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM applications WHERE id = $1 AND account_id = $2)`, applicationID, accountID).Scan(&exists); err != nil {
		return nil, fmt.Errorf("check correction application: %w", err)
	}
	if !exists {
		return nil, ErrNotFound
	}
	rows, err := r.pool.Query(ctx, correctionSelect+`
		WHERE c.application_id = $1 AND c.account_id = $2
		ORDER BY c.created_at DESC, c.id DESC
	`, applicationID, accountID)
	if err != nil {
		return nil, fmt.Errorf("list corrections: %w", err)
	}
	defer rows.Close()
	corrections := make([]Correction, 0)
	for rows.Next() {
		correction, err := scanCorrection(rows)
		if err != nil {
			return nil, fmt.Errorf("scan correction: %w", err)
		}
		corrections = append(corrections, correction)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate corrections: %w", err)
	}
	return corrections, nil
}

func (r *PostgresRepository) ListAdminCorrections(ctx context.Context, adminID uuid.UUID, query AdminCorrectionQuery) ([]AdminCorrectionRecord, error) {
	if err := r.requireAdmin(ctx, adminID); err != nil {
		return nil, err
	}
	if err := query.Validate(); err != nil {
		return nil, err
	}
	// The pending queue is worked oldest first; reviewed history newest first.
	order := "c.reviewed_at DESC, c.id DESC"
	if query.Status == CorrectionStatusPending {
		order = "c.created_at ASC, c.id ASC"
	}
	rows, err := r.pool.Query(ctx, adminCorrectionSelect+`
		WHERE c.status = $1
		ORDER BY `+order+`
		LIMIT $2 OFFSET $3
	`, query.Status, query.Limit, query.Offset)
	if err != nil {
		return nil, fmt.Errorf("list admin corrections: %w", err)
	}
	defer rows.Close()
	records := make([]AdminCorrectionRecord, 0)
	for rows.Next() {
		record, err := scanAdminCorrection(rows)
		if err != nil {
			return nil, fmt.Errorf("scan admin correction: %w", err)
		}
		records = append(records, record)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate admin corrections: %w", err)
	}
	return records, nil
}

func (r *PostgresRepository) ReviewCorrection(ctx context.Context, adminID, correctionID uuid.UUID, input CorrectionReviewInput) (AdminCorrectionRecord, error) {
	if err := r.requireAdmin(ctx, adminID); err != nil {
		return AdminCorrectionRecord{}, err
	}
	if err := input.Validate(); err != nil {
		return AdminCorrectionRecord{}, err
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return AdminCorrectionRecord{}, fmt.Errorf("begin correction review: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var applicationID uuid.UUID
	var status, requestedLast4 string
	err = tx.QueryRow(ctx, `
		SELECT application_id, status, candidate_number_last4
		FROM application_corrections
		WHERE id = $1
		FOR UPDATE
	`, correctionID).Scan(&applicationID, &status, &requestedLast4)
	if errors.Is(err, pgx.ErrNoRows) {
		return AdminCorrectionRecord{}, ErrNotFound
	}
	if err != nil {
		return AdminCorrectionRecord{}, fmt.Errorf("lock correction: %w", err)
	}
	if status != CorrectionStatusPending {
		return AdminCorrectionRecord{}, ErrInvalidStatus
	}
	before := map[string]any{"status": CorrectionStatusPending}
	after := map[string]any{}
	newStatus := CorrectionStatusRejected
	if input.Approved {
		newStatus = CorrectionStatusApproved
		var applicationStatus string
		var previousLast4 *string
		err := tx.QueryRow(ctx, `SELECT status, candidate_number_last4 FROM applications WHERE id = $1 FOR UPDATE`, applicationID).Scan(&applicationStatus, &previousLast4)
		if err != nil {
			return AdminCorrectionRecord{}, fmt.Errorf("lock corrected application: %w", err)
		}
		if applicationStatus != "confirmed" {
			return AdminCorrectionRecord{}, ErrInvalidStatus
		}
		if _, err := tx.Exec(ctx, `
			UPDATE applications a
			SET candidate_number_ciphertext = c.candidate_number_ciphertext,
			    candidate_number_lookup_hash = c.candidate_number_lookup_hash,
			    candidate_number_last4 = c.candidate_number_last4,
			    candidate_name_ciphertext = COALESCE(c.candidate_name_ciphertext, a.candidate_name_ciphertext)
			FROM application_corrections c
			WHERE a.id = $1 AND c.id = $2
		`, applicationID, correctionID); err != nil {
			return AdminCorrectionRecord{}, mapResultError(err)
		}
		if err := MatchApplicationResultsTx(ctx, tx, applicationID); err != nil {
			return AdminCorrectionRecord{}, err
		}
		before["candidate_number_last4"] = previousLast4
		after["candidate_number_last4"] = requestedLast4
	}
	after["status"] = newStatus
	var reviewReason *string
	if trimmed := strings.TrimSpace(input.Reason); trimmed != "" {
		reviewReason = &trimmed
	}
	if _, err := tx.Exec(ctx, `
		UPDATE application_corrections
		SET status = $2, review_reason = $3, reviewed_by = $4, reviewed_at = CURRENT_TIMESTAMP
		WHERE id = $1
	`, correctionID, newStatus, reviewReason, adminID); err != nil {
		return AdminCorrectionRecord{}, fmt.Errorf("update correction review: %w", err)
	}
	// The free-text review reason is not copied into the audit log because an
	// administrator could paste a full candidate number or name into it.
	if _, err := tx.Exec(ctx, `
		INSERT INTO audit_log (actor_account_id, action, entity_type, entity_key, before_data, after_data, reason)
		VALUES ($1, 'review', 'application_correction', $2, $3::jsonb, $4::jsonb, 'administrator reviewed candidate number correction')
	`, adminID, correctionID.String(), mustJSON(before), mustJSON(after)); err != nil {
		return AdminCorrectionRecord{}, fmt.Errorf("record correction review: %w", err)
	}
	record, err := scanAdminCorrection(tx.QueryRow(ctx, adminCorrectionSelect+` WHERE c.id = $1`, correctionID))
	if err != nil {
		return AdminCorrectionRecord{}, fmt.Errorf("load reviewed correction: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return AdminCorrectionRecord{}, fmt.Errorf("commit correction review: %w", err)
	}
	return record, nil
}
