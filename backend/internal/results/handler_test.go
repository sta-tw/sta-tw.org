package results

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"sta-backend/internal/auth"
)

func TestParseAdminBatchQuery(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/api/v1/admin/results/batches?academic_year=116&school_code=001&status=pending_review&limit=20&offset=40", nil)
	query, err := parseAdminBatchQuery(request)
	if err != nil {
		t.Fatalf("parseAdminBatchQuery() error = %v", err)
	}
	if query.AcademicYear != 116 || query.SchoolCode != "001" || query.Status != ResultBatchStatusPendingReview || query.Limit != 20 || query.Offset != 40 {
		t.Fatalf("parseAdminBatchQuery() = %#v", query)
	}

	badRequest := httptest.NewRequest(http.MethodGet, "/api/v1/admin/results/batches?limit=101", nil)
	if _, err := parseAdminBatchQuery(badRequest); err == nil {
		t.Fatal("invalid query unexpectedly accepted")
	}
}

func TestWriteResultJSONDisablesCaching(t *testing.T) {
	recorder := httptest.NewRecorder()
	writeResultJSON(recorder, http.StatusOK, map[string]string{"status": "ok"})
	if got := recorder.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
	if !strings.Contains(recorder.Body.String(), `"status":"ok"`) {
		t.Fatalf("response body = %q", recorder.Body.String())
	}
}

func TestRegisterRoutesContainsOnlyCoreResultPaths(t *testing.T) {
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	handler, err := NewHandler(&auth.Service{}, &routeProbeRepository{}, cipher, make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)

	for _, route := range []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/v1/applications/00000000-0000-0000-0000-000000000001/result"},
		{http.MethodGet, "/api/v1/applications/00000000-0000-0000-0000-000000000001/result/board"},
		{http.MethodGet, "/api/v1/applications/00000000-0000-0000-0000-000000000001/inquiries"},
		{http.MethodPut, "/api/v1/applications/00000000-0000-0000-0000-000000000001/candidate-number"},
		{http.MethodPut, "/api/v1/applications/00000000-0000-0000-0000-000000000001/willingness"},
		{http.MethodPost, "/api/v1/applications/00000000-0000-0000-0000-000000000001/corrections"},
		{http.MethodGet, "/api/v1/applications/00000000-0000-0000-0000-000000000001/corrections"},
		{http.MethodGet, "/api/v1/admin/applications/corrections"},
		{http.MethodPost, "/api/v1/admin/applications/corrections/00000000-0000-0000-0000-000000000001/review"},
	} {
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, httptest.NewRequest(route.method, route.path, nil))
		if recorder.Code != http.StatusUnauthorized {
			t.Fatalf("core result path %q returned %d, want authentication gate", route.path, recorder.Code)
		}
	}

	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/internal/telegram-cross-check/users/42/dashboard", nil))
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("Telegram-specific path returned %d, want not found", recorder.Code)
	}
}

func TestBoardEntryIsAnonymous(t *testing.T) {
	rank := 3
	value := int16(80)
	entries := []BoardEntry{
		{Label: BoardLabel(ResultStatusAdmitted, &rank), ResultStatus: ResultStatusAdmitted, Registered: true, Willingness: &value},
		{Label: BoardLabel(ResultStatusWaitlisted, &rank), ResultStatus: ResultStatusWaitlisted, IsMe: true},
	}
	recorder := httptest.NewRecorder()
	writeResultJSON(recorder, http.StatusOK, map[string]any{"data": entries})
	body := recorder.Body.String()
	want := `{"data":[{"label":"正取","result_status":"admitted","registered":true,"willingness":80,"is_me":false},{"label":"備取 3","result_status":"waitlisted","registered":false,"is_me":true}]}`
	if strings.TrimSpace(body) != want {
		t.Fatalf("board body = %s, want %s", body, want)
	}
	for _, forbidden := range []string{"candidate", "masked_name", "account", `"id"`} {
		if strings.Contains(body, forbidden) {
			t.Fatalf("board body leaks %q: %s", forbidden, body)
		}
	}
}

type routeProbeRepository struct{}

func (*routeProbeRepository) SetCandidateNumber(context.Context, uuid.UUID, uuid.UUID, []byte, []byte, bool, []byte, string) error {
	return nil
}

func (*routeProbeRepository) GetReport(context.Context, uuid.UUID, uuid.UUID) (Report, error) {
	return Report{}, nil
}

func (*routeProbeRepository) GetBoard(context.Context, uuid.UUID, uuid.UUID) ([]BoardEntry, error) {
	return nil, nil
}

func (*routeProbeRepository) ListInquiries(context.Context, uuid.UUID, uuid.UUID) ([]Inquiry, error) {
	return nil, nil
}

func (*routeProbeRepository) SetWillingness(context.Context, uuid.UUID, uuid.UUID, int16, *uuid.UUID) (WillingnessResponse, error) {
	return WillingnessResponse{}, nil
}

func (*routeProbeRepository) IsAdmin(context.Context, uuid.UUID) (bool, error) { return false, nil }

func (*routeProbeRepository) CreateCorrection(context.Context, uuid.UUID, uuid.UUID, NewCorrection) (Correction, error) {
	return Correction{}, nil
}

func (*routeProbeRepository) ListCorrections(context.Context, uuid.UUID, uuid.UUID) ([]Correction, error) {
	return nil, nil
}

func (*routeProbeRepository) ListAdminCorrections(context.Context, uuid.UUID, AdminCorrectionQuery) ([]AdminCorrectionRecord, error) {
	return nil, nil
}

func (*routeProbeRepository) ReviewCorrection(context.Context, uuid.UUID, uuid.UUID, CorrectionReviewInput) (AdminCorrectionRecord, error) {
	return AdminCorrectionRecord{}, nil
}

func TestParseAdminCorrectionQuery(t *testing.T) {
	query, err := parseAdminCorrectionQuery(httptest.NewRequest(http.MethodGet, "/api/v1/admin/applications/corrections", nil))
	if err != nil || query.Status != CorrectionStatusPending || query.Limit != 50 || query.Offset != 0 {
		t.Fatalf("default query = %#v, %v", query, err)
	}
	query, err = parseAdminCorrectionQuery(httptest.NewRequest(http.MethodGet, "/api/v1/admin/applications/corrections?status=rejected&limit=10&offset=20", nil))
	if err != nil || query.Status != CorrectionStatusRejected || query.Limit != 10 || query.Offset != 20 {
		t.Fatalf("explicit query = %#v, %v", query, err)
	}
	for _, raw := range []string{"status=open", "limit=0", "limit=101", "offset=-1", "limit=x"} {
		if _, err := parseAdminCorrectionQuery(httptest.NewRequest(http.MethodGet, "/api/v1/admin/applications/corrections?"+raw, nil)); err == nil {
			t.Fatalf("query %q unexpectedly accepted", raw)
		}
	}
}

func TestCorrectionReviewAndReasonValidation(t *testing.T) {
	if (CorrectionReviewInput{Approved: true}).Validate() != nil {
		t.Fatal("approval without reason rejected")
	}
	if (CorrectionReviewInput{Approved: false, Reason: "  "}).Validate() == nil {
		t.Fatal("rejection without reason accepted")
	}
	if (CorrectionReviewInput{Approved: false, Reason: strings.Repeat("a", 2001)}).Validate() == nil {
		t.Fatal("over-long review reason accepted")
	}
	if _, err := NormalizeCorrectionReason(strings.Repeat("字", 500)); err != nil {
		t.Fatalf("500-rune reason rejected: %v", err)
	}
	if _, err := NormalizeCorrectionReason(strings.Repeat("字", 501)); err == nil {
		t.Fatal("501-rune reason accepted")
	}
	if _, err := NormalizeCorrectionReason(" \t "); err == nil {
		t.Fatal("blank reason accepted")
	}
}

func TestCorrectionViewOmitsFullCandidateData(t *testing.T) {
	recorder := httptest.NewRecorder()
	writeResultJSON(recorder, http.StatusOK, map[string]any{"data": Correction{ID: uuid.New(), Status: CorrectionStatusPending, CandidateNumberLast4: "4567", CandidateNameSet: true, Reason: "typo"}})
	body := recorder.Body.String()
	for _, forbidden := range []string{`"candidate_number"`, `"candidate_name"`, "ciphertext", "lookup"} {
		if strings.Contains(body, forbidden) {
			t.Fatalf("correction body leaks %q: %s", forbidden, body)
		}
	}
}
