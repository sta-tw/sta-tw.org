package admissions

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

type fakeRepository struct {
	program                        Program
	displayLatestAcademicYear      int
	displayLatestAcademicYearIsSet bool
	displayLatestAcademicYearErr   error
}

type recordingProgramRepository struct {
	fakeRepository
	query  ProgramQuery
	calls  int
}

func (f *recordingProgramRepository) ListPrograms(_ context.Context, query ProgramQuery) ([]Program, error) {
	f.query = query
	f.calls++
	return []Program{}, nil
}

func (f fakeRepository) ListPrograms(context.Context, ProgramQuery) ([]Program, error) {
	return []Program{f.program}, nil
}

func (f fakeRepository) GetProgram(_ context.Context, identifier ProgramIdentifier) (Program, error) {
	if identifier.String() != f.program.ProgramIdentifier {
		return Program{}, ErrNotFound
	}
	return f.program, nil
}

func (f fakeRepository) ListSchools(context.Context, int) ([]School, error) {
	return []School{{SchoolCode: "001", SchoolName: "測試大學"}}, nil
}

func (f fakeRepository) GetDisplayLatestAcademicYear(context.Context) (int, bool, error) {
	return f.displayLatestAcademicYear, f.displayLatestAcademicYearIsSet, f.displayLatestAcademicYearErr
}

func TestHandlerProgramRoutes(t *testing.T) {
	handler, err := NewHandler(fakeRepository{program: Program{ProgramIdentifier: "116-001-023"}})
	if err != nil {
		t.Fatalf("NewHandler() error = %v", err)
	}
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/v1/admissions/programs/116-001-023", nil)
	mux.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}

	recorder = httptest.NewRecorder()
	request = httptest.NewRequest(http.MethodGet, "/api/v1/admissions/programs/116-1-023", nil)
	mux.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("invalid identifier status = %d, want %d", recorder.Code, http.StatusBadRequest)
	}
}

func TestHandlerProgramQueryBounds(t *testing.T) {
	handler, _ := NewHandler(fakeRepository{})
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)
	for _, test := range []struct {
		limit      string
		wantStatus int
	}{
		{limit: "1", wantStatus: http.StatusOK},
		{limit: "500", wantStatus: http.StatusOK},
		{limit: "501", wantStatus: http.StatusBadRequest},
	} {
		t.Run("limit="+test.limit, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, "/api/v1/admissions/programs?limit="+test.limit, nil)
			mux.ServeHTTP(recorder, request)
			if recorder.Code != test.wantStatus {
				t.Fatalf("status = %d, want %d", recorder.Code, test.wantStatus)
			}
		})
	}
}

func TestHandlerProgramAllYearsQuery(t *testing.T) {
	repository := &recordingProgramRepository{}
	handler, err := NewHandler(repository)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/v1/admissions/programs?all_years=true&school_code=001&q=%E5%9C%8B%E6%96%87&limit=25&offset=50", nil)
	mux.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("all-years status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	if repository.calls != 1 {
		t.Fatalf("ListPrograms calls = %d, want 1", repository.calls)
	}
	if !repository.query.AllYears || repository.query.AcademicYear != 0 || repository.query.SchoolCode != "001" || repository.query.Search != "國文" || repository.query.Limit != 25 || repository.query.Offset != 50 {
		t.Fatalf("ListPrograms query = %+v, want all-years query and preserved filters", repository.query)
	}

	for _, raw := range []string{
		"all_years=",
		"all_years=yes",
		"all_years=TRUE",
		"all_years=true&all_years=false",
		"all_years=true&academic_year=117",
		"all_years=true&academic_year=",
		"all_years=true&program_code=023",
		"all_years=true&program_code=",
	} {
		t.Run(raw, func(t *testing.T) {
			before := repository.calls
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, "/api/v1/admissions/programs?"+raw, nil)
			mux.ServeHTTP(recorder, request)
			if recorder.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, body = %s, want %d", recorder.Code, recorder.Body.String(), http.StatusBadRequest)
			}
			if repository.calls != before {
				t.Fatalf("ListPrograms calls = %d after invalid query, want %d", repository.calls, before)
			}
		})
	}

	recorder = httptest.NewRecorder()
	request = httptest.NewRequest(http.MethodGet, "/api/v1/admissions/programs?all_years=false&academic_year=117&program_code=023", nil)
	mux.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK || repository.query.AllYears || repository.query.AcademicYear != 117 || repository.query.ProgramCode != "023" {
		t.Fatalf("all_years=false status=%d query=%+v body=%s", recorder.Code, repository.query, recorder.Body.String())
	}
}

func TestHandlerDisplayLatestAcademicYear(t *testing.T) {
	tests := []struct {
		name     string
		repo     fakeRepository
		cached   bool
		wantCode int
		wantYear int
	}{
		{
			name:     "configured year through cached production wrapper",
			repo:     fakeRepository{displayLatestAcademicYear: 117, displayLatestAcademicYearIsSet: true},
			cached:   true,
			wantCode: http.StatusOK,
			wantYear: 117,
		},
		{
			name:     "zero when no year is available",
			repo:     fakeRepository{},
			wantCode: http.StatusOK,
			wantYear: 0,
		},
		{
			name:     "invalid setting is an internal error",
			repo:     fakeRepository{displayLatestAcademicYearErr: errors.New("invalid displayed latest academic year setting")},
			cached:   true,
			wantCode: http.StatusInternalServerError,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			var repository Repository = test.repo
			if test.cached {
				repository = NewCachedRepository(repository, nil, 0)
			}
			handler, err := NewHandler(repository)
			if err != nil {
				t.Fatalf("NewHandler() error = %v", err)
			}
			mux := http.NewServeMux()
			handler.RegisterRoutes(mux)

			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, "/api/v1/admissions/display-latest-year", nil)
			mux.ServeHTTP(recorder, request)
			if recorder.Code != test.wantCode {
				t.Fatalf("status = %d, body = %s; want %d", recorder.Code, recorder.Body.String(), test.wantCode)
			}
			if got := recorder.Header().Get("Cache-Control"); got != "no-store" {
				t.Fatalf("Cache-Control = %q, want no-store", got)
			}
			if test.wantCode != http.StatusOK {
				return
			}

			var payload map[string]json.RawMessage
			if err := json.Unmarshal(recorder.Body.Bytes(), &payload); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if len(payload) != 1 {
				t.Fatalf("top-level response keys = %v, want only data", payload)
			}
			var data map[string]json.RawMessage
			if err := json.Unmarshal(payload["data"], &data); err != nil {
				t.Fatalf("decode data: %v", err)
			}
			if len(data) != 1 {
				t.Fatalf("data keys = %v, want only academic_year", data)
			}
			var gotYear int
			if err := json.Unmarshal(data["academic_year"], &gotYear); err != nil {
				t.Fatalf("decode academic_year: %v", err)
			}
			if gotYear != test.wantYear {
				t.Fatalf("academic_year = %d, want %d", gotYear, test.wantYear)
			}
		})
	}
}

func TestFakeRepositoryNotFound(t *testing.T) {
	repository := fakeRepository{program: Program{ProgramIdentifier: "116-001-023"}}
	_, err := repository.GetProgram(context.Background(), ProgramIdentifier{AcademicYear: 116, SchoolCode: "001", ProgramCode: "024"})
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("error = %v, want not found", err)
	}
}
