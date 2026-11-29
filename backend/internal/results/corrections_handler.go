package results

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"sta-backend/internal/auth"
)

func (h *Handler) createCorrection(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireVerified(w, r, true)
	if !ok {
		return
	}
	applicationID, err := parseApplicationID(r)
	if err != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_application_id", "application id is invalid")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	var input CorrectionInput
	if err := decodeResultJSON(r, &input); err != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_request", "correction request is invalid")
		return
	}
	reason, err := NormalizeCorrectionReason(input.Reason)
	if err != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_request", "correction reason is invalid")
		return
	}
	candidateNumber, err := NormalizeCandidateNumber(input.CandidateNumber)
	if err != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_candidate_number", "candidate number is invalid")
		return
	}
	numberCiphertext, err := h.cipher.Seal(candidateNumber)
	if err != nil {
		writeResultError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	nameCiphertext, ok := h.sealOptionalCandidateName(w, input.CandidateName)
	if !ok {
		return
	}
	lookupHash, err := auth.LookupHash(h.lookupKey, candidateNumber)
	if err != nil {
		writeResultError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	correction, err := h.repository.CreateCorrection(r.Context(), session.Session.Account.ID, applicationID, NewCorrection{
		CandidateNumberCiphertext: numberCiphertext,
		CandidateNameCiphertext:   nameCiphertext,
		LookupHash:                lookupHash,
		Last4:                     LastFour(candidateNumber),
		Reason:                    reason,
	})
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	writeResultJSON(w, http.StatusCreated, map[string]any{"data": correction})
}

func (h *Handler) listCorrections(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireVerified(w, r, false)
	if !ok {
		return
	}
	applicationID, err := parseApplicationID(r)
	if err != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_application_id", "application id is invalid")
		return
	}
	corrections, err := h.repository.ListCorrections(r.Context(), session.Session.Account.ID, applicationID)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	writeResultJSON(w, http.StatusOK, map[string]any{"data": corrections})
}

func (h *Handler) listAdminCorrections(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireAdmin(w, r, false)
	if !ok {
		return
	}
	query, err := parseAdminCorrectionQuery(r)
	if err != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_query", "correction query is invalid")
		return
	}
	records, err := h.repository.ListAdminCorrections(r.Context(), session.Session.Account.ID, query)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	corrections := make([]AdminCorrection, 0, len(records))
	for _, record := range records {
		correction, err := h.decryptAdminCorrection(record)
		if err != nil {
			writeResultError(w, http.StatusInternalServerError, "internal_error", "internal server error")
			return
		}
		corrections = append(corrections, correction)
	}
	writeResultJSON(w, http.StatusOK, map[string]any{
		"data": corrections,
		"meta": map[string]any{"limit": query.Limit, "offset": query.Offset, "count": len(corrections)},
	})
}

func (h *Handler) reviewCorrection(w http.ResponseWriter, r *http.Request) {
	session, ok := h.requireAdmin(w, r, true)
	if !ok {
		return
	}
	correctionID, err := uuid.Parse(strings.TrimSpace(r.PathValue("correctionID")))
	if err != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_correction_id", "correction id is invalid")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
	var input CorrectionReviewInput
	if err := decodeResultJSON(r, &input); err != nil || input.Validate() != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_review", "correction review is invalid")
		return
	}
	record, err := h.repository.ReviewCorrection(r.Context(), session.Session.Account.ID, correctionID, input)
	if err != nil {
		h.writeRepositoryError(w, err)
		return
	}
	correction, err := h.decryptAdminCorrection(record)
	if err != nil {
		writeResultError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	writeResultJSON(w, http.StatusOK, map[string]any{"data": correction})
}

// sealOptionalCandidateName treats a missing or blank name as "not provided".
func (h *Handler) sealOptionalCandidateName(w http.ResponseWriter, raw *string) ([]byte, bool) {
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return nil, true
	}
	name, err := NormalizeCandidateName(*raw)
	if err != nil {
		writeResultError(w, http.StatusBadRequest, "invalid_candidate_name", "candidate name is invalid")
		return nil, false
	}
	ciphertext, err := h.cipher.Seal(name)
	if err != nil {
		writeResultError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return nil, false
	}
	return ciphertext, true
}

func (h *Handler) decryptAdminCorrection(record AdminCorrectionRecord) (AdminCorrection, error) {
	correction := AdminCorrection{
		ID:                record.ID,
		Status:            record.Status,
		Username:          record.Username,
		AcademicYear:      record.AcademicYear,
		SchoolName:        record.SchoolName,
		ProgramName:       record.ProgramName,
		ProgramIdentifier: record.ProgramIdentifier,
		Reason:            record.Reason,
		ReviewReason:      record.ReviewReason,
		CreatedAt:         record.CreatedAt,
		ReviewedAt:        record.ReviewedAt,
	}
	var err error
	if len(record.CurrentNumberCiphertext) > 0 {
		if correction.CurrentCandidateNumber, err = h.cipher.Open(record.CurrentNumberCiphertext); err != nil {
			return AdminCorrection{}, err
		}
	}
	if correction.CurrentCandidateName, err = h.openOptional(record.CurrentNameCiphertext); err != nil {
		return AdminCorrection{}, err
	}
	if correction.RequestedCandidateNumber, err = h.cipher.Open(record.RequestedNumberCiphertext); err != nil {
		return AdminCorrection{}, err
	}
	if correction.RequestedCandidateName, err = h.openOptional(record.RequestedNameCiphertext); err != nil {
		return AdminCorrection{}, err
	}
	return correction, nil
}

func (h *Handler) openOptional(ciphertext []byte) (*string, error) {
	if len(ciphertext) == 0 {
		return nil, nil
	}
	value, err := h.cipher.Open(ciphertext)
	if err != nil {
		return nil, err
	}
	return &value, nil
}

func (h *Handler) requireAdmin(w http.ResponseWriter, r *http.Request, mutation bool) (auth.RequestSession, bool) {
	session, err := h.authService.Authenticate(r.Context(), r)
	if err != nil {
		if errors.Is(err, auth.ErrAdminMFARequired) || errors.Is(err, auth.ErrAdminMFAInvalid) {
			writeResultError(w, http.StatusPreconditionRequired, "admin_mfa_required", "administrator MFA verification is required")
			return auth.RequestSession{}, false
		}
		writeResultError(w, http.StatusUnauthorized, "unauthorized", "authentication is required")
		return auth.RequestSession{}, false
	}
	if mutation {
		if err := h.authService.AuthorizeMutation(r, session); err != nil {
			writeResultError(w, http.StatusForbidden, "csrf_required", "request verification failed")
			return auth.RequestSession{}, false
		}
	}
	isAdmin, err := h.repository.IsAdmin(r.Context(), session.Session.Account.ID)
	if err != nil {
		writeResultError(w, http.StatusInternalServerError, "internal_error", "internal server error")
		return auth.RequestSession{}, false
	}
	if !isAdmin {
		writeResultError(w, http.StatusForbidden, "admin_required", "administrator permission is required")
		return auth.RequestSession{}, false
	}
	if err := h.authService.RequireAdminMFA(r.Context(), session.Session.Account.ID, r.Header.Get("X-MFA-Code")); err != nil {
		writeResultError(w, http.StatusPreconditionRequired, "admin_mfa_required", "administrator MFA verification is required")
		return auth.RequestSession{}, false
	}
	return session, true
}

func parseAdminCorrectionQuery(r *http.Request) (AdminCorrectionQuery, error) {
	values := r.URL.Query()
	query := AdminCorrectionQuery{Status: strings.TrimSpace(values.Get("status")), Limit: 50}
	if query.Status == "" {
		query.Status = CorrectionStatusPending
	}
	if raw := strings.TrimSpace(values.Get("limit")); raw != "" {
		limit, err := strconv.Atoi(raw)
		if err != nil {
			return AdminCorrectionQuery{}, ErrInvalidQuery
		}
		query.Limit = limit
	}
	if raw := strings.TrimSpace(values.Get("offset")); raw != "" {
		offset, err := strconv.Atoi(raw)
		if err != nil {
			return AdminCorrectionQuery{}, ErrInvalidQuery
		}
		query.Offset = offset
	}
	if err := query.Validate(); err != nil {
		return AdminCorrectionQuery{}, err
	}
	return query, nil
}
