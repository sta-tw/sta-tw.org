//go:build integration

package admissions

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"sta-backend/internal/dbtest"
)

func TestPublicDisplayLatestAcademicYearAcrossSettings(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repository, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	schoolCode := dbtest.AnySchoolCode(t, ctx, pool)
	dbtest.InsertPublishedProgram(t, ctx, pool, 116, schoolCode, "981")
	dbtest.InsertPublishedProgram(t, ctx, pool, 117, schoolCode, "981")

	// Remove any value initialized by migrations so the getter exercises its
	// existing published-positive-quota fallback against the newly seeded years.
	if _, err := pool.Exec(ctx, `DELETE FROM app_settings WHERE key = $1`, displayLatestAcademicYearSettingKey); err != nil {
		t.Fatalf("delete initialized display year setting: %v", err)
	}

	adminID := dbtest.InsertAdmin(t, ctx, pool)
	publicRepository := NewCachedRepository(repository, nil, 0)
	handler, err := NewHandler(publicRepository)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)

	assertYear := func(want int) {
		t.Helper()
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodGet, "/api/v1/admissions/display-latest-year", nil)
		mux.ServeHTTP(recorder, request)
		if recorder.Code != http.StatusOK {
			t.Fatalf("display year status = %d, body = %s", recorder.Code, recorder.Body.String())
		}
		var response struct {
			Data struct {
				AcademicYear int `json:"academic_year"`
			} `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatalf("decode display year response: %v", err)
		}
		if response.Data.AcademicYear != want {
			t.Fatalf("display year = %d, want %d", response.Data.AcademicYear, want)
		}
	}

	assertYear(117) // no setting: fallback follows the newest published year
	if err := repository.SetDisplayLatestAcademicYear(ctx, adminID, 116); err != nil {
		t.Fatalf("set display year to 116: %v", err)
	}
	assertYear(116)
	if err := repository.SetDisplayLatestAcademicYear(ctx, adminID, 117); err != nil {
		t.Fatalf("advance display year to 117: %v", err)
	}
	assertYear(117)
}
