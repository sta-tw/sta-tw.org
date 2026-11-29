package content

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestNormalizeExperienceExtras(t *testing.T) {
	id := uuid.New()
	tests := []struct {
		name          string
		summary       string
		thumbnail     *ExperienceThumbnail
		wantErr       error
		wantSummary   string
		wantThumbnail ExperienceThumbnail
	}{
		{name: "defaults to body", summary: "  hi  ", wantSummary: "hi", wantThumbnail: ExperienceThumbnail{Source: ThumbnailSourceBody}},
		{name: "none", thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceNone}, wantThumbnail: ExperienceThumbnail{Source: ThumbnailSourceNone}},
		{name: "upload relative", thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(id)}, wantThumbnail: ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(id)}},
		{name: "upload absolute", thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: "https://example.com" + ThumbnailURL(id)}, wantThumbnail: ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(id)}},
		{name: "500 runes", summary: strings.Repeat("字", 500), wantSummary: strings.Repeat("字", 500), wantThumbnail: ExperienceThumbnail{Source: ThumbnailSourceBody}},
		{name: "501 runes", summary: strings.Repeat("字", 501), wantErr: ErrInvalidSummary},
		{name: "control character", summary: "a\x00b", wantErr: ErrInvalidSummary},
		{name: "unknown source", thumbnail: &ExperienceThumbnail{Source: "cover"}, wantErr: ErrInvalidThumbnail},
		{name: "body with url", thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceBody, URL: ThumbnailURL(id)}, wantErr: ErrInvalidThumbnail},
		{name: "upload without url", thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload}, wantErr: ErrInvalidThumbnail},
		{name: "upload foreign url", thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: "https://cdn.example.com/a.png"}, wantErr: ErrInvalidThumbnail},
		{name: "upload with query", thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(id) + "?x=1"}, wantErr: ErrInvalidThumbnail},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			summary, thumbnail := tt.summary, tt.thumbnail
			err := normalizeExperienceExtras(&summary, &thumbnail)
			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("error = %v, want %v", err, tt.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("error = %v", err)
			}
			if summary != tt.wantSummary || *thumbnail != tt.wantThumbnail {
				t.Fatalf("got (%q, %+v), want (%q, %+v)", summary, *thumbnail, tt.wantSummary, tt.wantThumbnail)
			}
		})
	}
}

func TestThumbnailFromColumns(t *testing.T) {
	id := uuid.New()
	if got := ThumbnailFromColumns(ThumbnailSourceUpload, &id); got.Source != ThumbnailSourceUpload || got.URL != "/api/v1/experience-thumbnails/"+id.String() {
		t.Fatalf("upload = %+v", got)
	}
	if got := ThumbnailFromColumns(ThumbnailSourceUpload, nil); got.Source != ThumbnailSourceNone {
		t.Fatalf("dangling upload = %+v", got)
	}
	if got := ThumbnailFromColumns(ThumbnailSourceBody, nil); got != (ExperienceThumbnail{Source: ThumbnailSourceBody}) {
		t.Fatalf("body = %+v", got)
	}
}

func TestWriteExtrasError(t *testing.T) {
	recorder := httptest.NewRecorder()
	if writeExtrasError(recorder, ErrInvalidThumbnail, "invalid_experience", "x") {
		t.Fatal("expected false")
	}
	if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), `"invalid_thumbnail"`) {
		t.Fatalf("got %d %s", recorder.Code, recorder.Body.String())
	}
	recorder = httptest.NewRecorder()
	writeExtrasError(recorder, ErrInvalidSummary, "invalid_experience", "x")
	if !strings.Contains(recorder.Body.String(), `"invalid_experience"`) {
		t.Fatalf("got %s", recorder.Body.String())
	}
}
