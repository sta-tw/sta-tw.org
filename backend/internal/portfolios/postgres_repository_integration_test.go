//go:build integration

package portfolios

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"

	"sta-backend/internal/dbtest"
)

func testFile(key string) *UploadedFile {
	return &UploadedFile{StorageKey: key, OriginalFileName: "cv.pdf", SizeBytes: 1024, SHA256Hex: strings.Repeat("a", 64)}
}

func TestPortfoliosReviewLifecycle(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	owner := dbtest.InsertStudent(t, ctx, pool)
	viewer := dbtest.InsertStudent(t, ctx, pool)
	admin := dbtest.InsertAdmin(t, ctx, pool)
	slug := "pf-" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	if _, err := pool.Exec(ctx, `
		INSERT INTO account_profiles (account_id, profile_slug) VALUES ($1, $2)
		ON CONFLICT (account_id) DO UPDATE SET profile_slug = EXCLUDED.profile_slug
	`, owner, slug); err != nil {
		t.Fatal(err)
	}

	portfolioID, itemID := uuid.New(), uuid.New()
	created, err := repo.Create(ctx, owner, portfolioID, SaveData{
		AcademicYear: 115, SchoolName: "國立臺灣大學", ProgramName: "資訊工程學系", Visibility: VisibilityPublic,
		Items: []ItemWrite{{ID: itemID, Name: "自傳", File: testFile("portfolios/test/a")}},
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if created.ReviewStatus != StatusDraft || len(created.Items) != 1 {
		t.Fatalf("created = %+v", created)
	}
	if created.AuthorProfileSlug == nil || *created.AuthorProfileSlug != slug {
		t.Fatalf("author profile slug = %v, want %q", created.AuthorProfileSlug, slug)
	}

	if _, err := repo.Review(ctx, admin, portfolioID, true, ""); !errors.Is(err, ErrInvalidState) {
		t.Fatalf("review of draft error = %v, want ErrInvalidState", err)
	}
	if _, err := repo.Submit(ctx, owner, portfolioID); err != nil {
		t.Fatalf("Submit: %v", err)
	}
	if _, err := repo.Review(ctx, owner, portfolioID, true, ""); !errors.Is(err, ErrNotAdmin) {
		t.Fatalf("non-admin review error = %v, want ErrNotAdmin", err)
	}
	queue, err := repo.ListAdmin(ctx, admin, AdminQuery{Status: StatusPendingReview, Limit: 100})
	if err != nil {
		t.Fatalf("ListAdmin: %v", err)
	}
	listed := false
	for _, item := range queue {
		if item.ID == portfolioID {
			listed = len(item.Items) == 1 && item.AuthorUsername != ""
		}
	}
	if !listed {
		t.Fatalf("pending portfolio missing items or author in admin queue: %+v", queue)
	}
	approved, err := repo.Review(ctx, admin, portfolioID, true, "")
	if err != nil || approved.ReviewStatus != StatusApproved {
		t.Fatalf("Review approve = %+v, %v", approved, err)
	}
	if shared, err := repo.HasApprovedShare(ctx, owner, 115); err != nil || shared {
		t.Fatalf("HasApprovedShare = %v, %v", shared, err)
	}

	found, err := repo.Browse(ctx, viewer, VisibilityPublic, []string{"台大", "資訊"}, false)
	if err != nil {
		t.Fatalf("Browse: %v", err)
	}
	if len(found) != 0 {
		// "台大" is not a substring of "國立臺灣大學"; ensure normalization only.
		t.Fatalf("unexpected match: %+v", found)
	}
	found, err = repo.Browse(ctx, viewer, VisibilityPublic, []string{"台灣", "資訊"}, false)
	if err != nil || len(found) != 1 {
		t.Fatalf("Browse normalized = %d, %v", len(found), err)
	}

	if _, err := repo.SetLike(ctx, viewer, portfolioID, true); err != nil {
		t.Fatal(err)
	}
	if err := repo.SetSaved(ctx, viewer, portfolioID, true); err != nil {
		t.Fatal(err)
	}
	saved, err := repo.ListSaved(ctx, viewer, false, false)
	if err != nil || len(saved) != 1 || !saved[0].Liked || !saved[0].Saved || saved[0].LikeCount != 1 {
		t.Fatalf("ListSaved = %+v, %v", saved, err)
	}

	newItem := uuid.New()
	updated, stale, err := repo.Update(ctx, owner, portfolioID, SaveData{
		AcademicYear: 115, SchoolName: "國立臺灣大學", ProgramName: "資訊工程學系", Visibility: VisibilityPublic,
		Items: []ItemWrite{
			{ID: newItem, Name: "讀書計畫", File: testFile("portfolios/test/b")},
			{ID: itemID, Existing: true, Name: "自傳", File: testFile("portfolios/test/c")},
		},
	})
	if err != nil {
		t.Fatalf("Update: %v", err)
	}
	if updated.ReviewStatus != StatusDraft || len(updated.Items) != 2 || updated.Items[0].ID != newItem {
		t.Fatalf("updated = %+v", updated)
	}
	if len(stale) != 1 || stale[0] != "portfolios/test/a" {
		t.Fatalf("stale keys = %v", stale)
	}
	if saved, err := repo.ListSaved(ctx, viewer, false, false); err != nil || len(saved) != 0 {
		t.Fatalf("draft portfolio still listed as saved: %d, %v", len(saved), err)
	}

	keys, err := repo.Delete(ctx, owner, portfolioID)
	if err != nil || len(keys) != 2 {
		t.Fatalf("Delete = %v, %v", keys, err)
	}
	if _, err := repo.GetMine(ctx, owner, portfolioID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("GetMine after delete error = %v", err)
	}
}

func TestExchangeBrowseUsesVerifiedCohort(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	school := dbtest.AnySchoolCode(t, ctx, pool)
	insert := func(year int, visibility string) (uuid.UUID, uuid.UUID) {
		t.Helper()
		owner := dbtest.InsertStudent(t, ctx, pool)
		if _, err := pool.Exec(ctx, `
            INSERT INTO student_verifications (account_id, academic_year, school_code, method, expires_at)
            VALUES ($1, $2, $3, 'admin', now() + interval '1 year')
        `, owner, year, school); err != nil {
			t.Fatal(err)
		}
		id := uuid.New()
		if _, err := pool.Exec(ctx, `
            INSERT INTO portfolios (id, account_id, academic_year, school_name, program_name, visibility, review_status)
            VALUES ($1, $2, $3, '測試學校', '測試系所', $4, 'approved')
        `, id, owner, year, visibility); err != nil {
			t.Fatal(err)
		}
		return owner, id
	}
	viewer, own := insert(115, VisibilityExchange)
	_, same := insert(115, VisibilityPublicExchange)
	_, other := insert(116, VisibilityExchange)
	_, public := insert(115, VisibilityPublic)
	portfolios, err := repo.Browse(ctx, viewer, VisibilityExchange, nil, false)
	if err != nil {
		t.Fatal(err)
	}
	visible := map[uuid.UUID]bool{}
	for _, item := range portfolios {
		visible[item.ID] = true
	}
	if !visible[own] || !visible[same] || visible[other] || visible[public] {
		t.Fatalf("exchange browse returned the wrong portfolios: %v", visible)
	}
	adminResults, err := repo.Browse(ctx, uuid.New(), VisibilityExchange, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	clear(visible)
	for _, item := range adminResults {
		visible[item.ID] = true
	}
	if !visible[own] || !visible[same] || !visible[other] || visible[public] {
		t.Fatalf("administrator exchange browse returned the wrong portfolios: %v", visible)
	}

	for _, year := range []int{0, 115, 116} {
		if got, err := repo.HasApprovedShare(ctx, viewer, year); err != nil || got != (year != 116) {
			t.Fatalf("eligible for year %d: %v, %v", year, got, err)
		}
	}
	if err := repo.SetSaved(ctx, viewer, other, true); err != nil {
		t.Fatal(err)
	}
	if saved, err := repo.ListSaved(ctx, viewer, true, false); err != nil || len(saved) != 0 {
		t.Fatalf("cross-cohort bookmark was visible: %v, %v", saved, err)
	}
}
