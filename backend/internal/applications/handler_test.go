package applications

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"sta-backend/internal/admissions"
	"sta-backend/internal/auth"
)

func TestRegisterRoutesCoexistWithResultRoutes(t *testing.T) {
	handler, err := NewHandler(&auth.Service{}, &probeRepository{})
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)
	// Mirrors the results handler patterns registered on the same mux in main.
	mux.HandleFunc("GET /api/v1/applications/{applicationID}/result", func(http.ResponseWriter, *http.Request) {})
	mux.HandleFunc("GET /api/v1/applications/{applicationID}/result/board", func(http.ResponseWriter, *http.Request) {})
	mux.HandleFunc("PUT /api/v1/applications/{applicationID}/candidate-number", func(http.ResponseWriter, *http.Request) {})
	mux.HandleFunc("PUT /api/v1/applications/{applicationID}/willingness", func(http.ResponseWriter, *http.Request) {})

	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodPut, "/api/v1/applications/preferences", strings.NewReader(`{"application_ids":[]}`)))
	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("preferences route returned %d, want authentication gate", recorder.Code)
	}
}

func TestPreferencesInputValidation(t *testing.T) {
	first, second := uuid.New(), uuid.New()
	cases := []struct {
		name string
		ids  []uuid.UUID
		want bool
	}{
		{"empty", nil, false},
		{"single", []uuid.UUID{first}, true},
		{"ordered", []uuid.UUID{first, second}, true},
		{"duplicate", []uuid.UUID{first, first}, false},
		{"nil id", []uuid.UUID{uuid.Nil}, false},
		{"too many", make([]uuid.UUID, MaxPreferences+1), false},
	}
	for _, tc := range cases {
		if got := validPreferenceIDs(tc.ids); got != tc.want {
			t.Fatalf("%s: validPreferenceIDs() = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestApplicationOptionalCrossCheckFields(t *testing.T) {
	encoded, err := json.Marshal(Application{ID: uuid.New(), Status: "confirmed"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "candidate_number_last4") || strings.Contains(string(encoded), "preference_rank") {
		t.Fatalf("unset fields were serialized: %s", encoded)
	}
	last4, rank := "3456", 2
	encoded, err = json.Marshal(Application{ID: uuid.New(), Status: "confirmed", CandidateNumberLast4: &last4, PreferenceRank: &rank})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(encoded), `"candidate_number_last4":"3456"`) || !strings.Contains(string(encoded), `"preference_rank":2`) {
		t.Fatalf("set fields missing: %s", encoded)
	}
}

type probeRepository struct{}

func (*probeRepository) IsAdmin(context.Context, uuid.UUID) (bool, error) { return false, nil }
func (*probeRepository) CreateConfirmed(context.Context, uuid.UUID, []admissions.ProgramIdentifier) ([]Application, error) {
	return nil, nil
}
func (*probeRepository) ListByAccount(context.Context, uuid.UUID) ([]Application, error) {
	return nil, nil
}
func (*probeRepository) SetPreferences(context.Context, uuid.UUID, []uuid.UUID) error { return nil }
func (*probeRepository) CreateServiceTicket(context.Context, uuid.UUID, admissions.ProgramIdentifier, string) (ServiceTicket, error) {
	return ServiceTicket{}, nil
}
func (*probeRepository) ListOpenServiceTickets(context.Context, uuid.UUID) ([]ServiceTicket, error) {
	return nil, nil
}
func (*probeRepository) ReviewServiceTicket(context.Context, uuid.UUID, uuid.UUID, ServiceTicketReviewInput) (ServiceTicket, error) {
	return ServiceTicket{}, nil
}
