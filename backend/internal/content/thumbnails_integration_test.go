//go:build integration

package content

import (
	"context"
	"errors"
	"sort"
	"strings"
	"testing"

	"github.com/google/uuid"

	"sta-backend/internal/dbtest"
	"sta-backend/internal/pagination"
)

func TestExperienceSummaryAndThumbnail(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	author := dbtest.InsertAccount(t, ctx, pool, "")
	other := dbtest.InsertAccount(t, ctx, pool, "")
	admin := dbtest.InsertAdmin(t, ctx, pool)
	sha := strings.Repeat("ab", 32)

	ownThumb, err := repo.CreateExperienceThumbnail(ctx, author, "experience-thumbnails/"+author.String()+"/"+uuid.NewString(), "image/png", 128, sha)
	if err != nil {
		t.Fatalf("CreateExperienceThumbnail: %v", err)
	}
	otherThumb, err := repo.CreateExperienceThumbnail(ctx, other, "experience-thumbnails/"+other.String()+"/"+uuid.NewString(), "image/webp", 64, sha)
	if err != nil {
		t.Fatalf("CreateExperienceThumbnail other: %v", err)
	}

	// Another account's upload cannot be attached.
	_, err = repo.CreateExperience(ctx, author, CreateExperienceInput{
		Title: "t", Body: "b",
		Thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(otherThumb)},
	})
	if !errors.Is(err, ErrInvalidThumbnail) {
		t.Fatalf("foreign thumbnail error = %v, want ErrInvalidThumbnail", err)
	}
	_, err = repo.CreateExperience(ctx, author, CreateExperienceInput{
		Title: "t", Body: "b",
		Thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(uuid.New())},
	})
	if !errors.Is(err, ErrInvalidThumbnail) {
		t.Fatalf("unknown thumbnail error = %v, want ErrInvalidThumbnail", err)
	}

	created, err := repo.CreateExperience(ctx, author, CreateExperienceInput{
		Title: "心得", Body: "內文", Summary: "摘要", Tags: []string{"面試", "備審"},
		Thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(ownThumb)},
	})
	if err != nil {
		t.Fatalf("CreateExperience: %v", err)
	}
	wantUpload := ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(ownThumb)}
	if created.Summary != "摘要" || created.Thumbnail != wantUpload {
		t.Fatalf("created extras = %q %+v", created.Summary, created.Thumbnail)
	}
	got, err := repo.GetExperience(ctx, &author, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Summary != "摘要" || got.Thumbnail != wantUpload {
		t.Fatalf("owner view extras = %q %+v", got.Summary, got.Thumbnail)
	}

	assertThumbnailVisible := func(label string, viewer *uuid.UUID, want bool) {
		t.Helper()
		key, err := repo.ExperienceThumbnailKey(ctx, viewer, ownThumb)
		if want && (err != nil || key == "") {
			t.Fatalf("%s: key=%q err=%v, want visible", label, key, err)
		}
		if !want && !errors.Is(err, ErrNotFound) {
			t.Fatalf("%s: err=%v, want ErrNotFound", label, err)
		}
	}
	// Draft: only the owner and administrators see the image.
	assertThumbnailVisible("draft anonymous", nil, false)
	assertThumbnailVisible("draft other", &other, false)
	assertThumbnailVisible("draft owner", &author, true)
	assertThumbnailVisible("draft admin", &admin, true)
	// An unattached upload is private too.
	if _, err := repo.ExperienceThumbnailKey(ctx, nil, otherThumb); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unattached anonymous err = %v", err)
	}

	if _, err := repo.SubmitRevision(ctx, author, created.CurrentRevisionID); err != nil {
		t.Fatalf("SubmitRevision: %v", err)
	}
	assertThumbnailVisible("pending anonymous", nil, false)
	revision, err := repo.AdminGetExperienceRevision(ctx, created.CurrentRevisionID)
	if err != nil {
		t.Fatal(err)
	}
	if revision.Summary != "摘要" || revision.Thumbnail != wantUpload {
		t.Fatalf("admin revision extras = %q %+v", revision.Summary, revision.Thumbnail)
	}
	sortedTags := func(tags []string) string {
		sorted := append([]string(nil), tags...)
		sort.Strings(sorted)
		return strings.Join(sorted, ",")
	}
	if got := sortedTags(revision.Tags); got != sortedTags([]string{"面試", "備審"}) {
		t.Fatalf("admin revision tags = %v", revision.Tags)
	}
	queue, _, err := repo.AdminListExperienceRevisions(ctx, "pending_review", 20, pagination.Cursor{})
	if err != nil {
		t.Fatal(err)
	}
	queued := false
	for _, item := range queue {
		if item.ID == created.CurrentRevisionID {
			queued = true
			if got := sortedTags(item.Tags); got != sortedTags([]string{"面試", "備審"}) {
				t.Fatalf("admin queue tags = %v", item.Tags)
			}
		}
	}
	if !queued {
		t.Fatal("pending revision missing from admin queue")
	}
	if _, err := repo.ReviewExperience(ctx, admin, created.CurrentRevisionID, ReviewInput{Approved: true}); err != nil {
		t.Fatalf("ReviewExperience: %v", err)
	}
	assertThumbnailVisible("published anonymous", nil, true)
	assertThumbnailVisible("published other", &other, true)

	list, _, err := repo.ListPublishedExperiences(ctx, 100, pagination.Cursor{})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, item := range list {
		if item.ID == created.ID {
			found = true
			if item.Summary != "摘要" || item.Thumbnail != wantUpload {
				t.Fatalf("list extras = %q %+v", item.Summary, item.Thumbnail)
			}
		}
	}
	if !found {
		t.Fatal("published experience missing from list")
	}

	// A new draft revision drops the picture; the public view keeps the
	// approved revision (and its thumbnail) until the draft is approved.
	revised, err := repo.CreateRevision(ctx, author, created.ID, CreateRevisionInput{
		Title: "心得 v2", Body: "內文", Thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceNone},
	})
	if err != nil {
		t.Fatalf("CreateRevision: %v", err)
	}
	if revised.Summary != "" || revised.Thumbnail != (ExperienceThumbnail{Source: ThumbnailSourceNone}) {
		t.Fatalf("revised extras = %q %+v", revised.Summary, revised.Thumbnail)
	}
	public, err := repo.GetExperience(ctx, nil, created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if public.Thumbnail != wantUpload || public.Summary != "摘要" {
		t.Fatalf("public extras after draft = %q %+v", public.Summary, public.Thumbnail)
	}
	assertThumbnailVisible("published with newer draft", nil, true)
	if _, err := repo.CreateRevision(ctx, author, created.ID, CreateRevisionInput{
		Title: "t", Body: "b", Thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(otherThumb)},
	}); !errors.Is(err, ErrInvalidThumbnail) {
		t.Fatalf("revision with foreign thumbnail err = %v", err)
	}

	// Approving the picture-less revision detaches the upload publicly.
	if _, err := repo.SubmitRevision(ctx, author, revised.CurrentRevisionID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.ReviewExperience(ctx, admin, revised.CurrentRevisionID, ReviewInput{Approved: true}); err != nil {
		t.Fatal(err)
	}
	assertThumbnailVisible("detached anonymous", nil, false)
	assertThumbnailVisible("detached owner", &author, true)

	// Re-attach, approve, then unpublish: hidden again.
	again, err := repo.CreateRevision(ctx, author, created.ID, CreateRevisionInput{
		Title: "v3", Body: "b", Thumbnail: &ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(ownThumb)},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.SubmitRevision(ctx, author, again.CurrentRevisionID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.ReviewExperience(ctx, admin, again.CurrentRevisionID, ReviewInput{Approved: true}); err != nil {
		t.Fatal(err)
	}
	assertThumbnailVisible("re-attached anonymous", nil, true)
	if err := repo.UnpublishExperience(ctx, author, created.ID); err != nil {
		t.Fatal(err)
	}
	assertThumbnailVisible("unpublished anonymous", nil, false)
	assertThumbnailVisible("unpublished owner", &author, true)

	// The database rejects inconsistent rows and an over-long summary.
	if _, err := pool.Exec(ctx, `UPDATE experience_revisions SET thumbnail_source = 'upload', thumbnail_key = NULL WHERE id = $1`, revised.CurrentRevisionID); err == nil {
		t.Fatal("upload without key was accepted")
	}
	if _, err := pool.Exec(ctx, `UPDATE experience_revisions SET summary = repeat('字', 501) WHERE id = $1`, revised.CurrentRevisionID); err == nil {
		t.Fatal("501-character summary was accepted")
	}
}
