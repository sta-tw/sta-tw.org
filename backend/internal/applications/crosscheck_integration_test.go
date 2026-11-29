//go:build integration

package applications

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"sta-backend/internal/admissions"
	"sta-backend/internal/auth"
	"sta-backend/internal/dbtest"
	"sta-backend/internal/results"
)

type crossCheckFixture struct {
	ctx     context.Context
	pool    *pgxpool.Pool
	apps    *PostgresRepository
	results *results.PostgresRepository
	cipher  *auth.FieldCipher
	key     []byte
	admin   uuid.UUID
	school  string
	program string
}

// newCrossCheckFixture publishes an official batch for one program with two
// admitted candidates, A1234567 and B7654321.
func newCrossCheckFixture(t *testing.T) *crossCheckFixture {
	t.Helper()
	ctx := context.Background()
	pool := dbtest.Pool(t)
	key := make([]byte, 32)
	apps, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	resultRepo, err := results.NewPostgresRepository(pool, key)
	if err != nil {
		t.Fatal(err)
	}
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	f := &crossCheckFixture{ctx: ctx, pool: pool, apps: apps, results: resultRepo, cipher: cipher, key: key,
		admin: dbtest.InsertAdmin(t, ctx, pool), school: dbtest.AnySchoolCode(t, ctx, pool), program: "801"}
	dbtest.InsertPublishedProgram(t, ctx, pool, 115, f.school, f.program)
	rank1, rank2 := 1, 2
	batchID, err := resultRepo.ImportOfficialBatch(ctx, f.admin, results.ImportBatchInput{
		AcademicYear: 115,
		SchoolCode:   f.school,
		SourceURL:    "https://admission.example.edu.tw/115-results.pdf",
		SourceSHA256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		Rows: []results.OfficialResultRow{
			{AcademicYear: 115, SchoolCode: f.school, ProgramCode: f.program, CandidateNumber: "A1234567", MaskedName: "王〇〇", ResultStatus: results.ResultStatusAdmitted, OfficialRank: &rank1, SourcePage: 1},
			{AcademicYear: 115, SchoolCode: f.school, ProgramCode: f.program, CandidateNumber: "B7654321", MaskedName: "李〇〇", ResultStatus: results.ResultStatusAdmitted, OfficialRank: &rank2, SourcePage: 1},
		},
	})
	if err != nil {
		t.Fatalf("ImportOfficialBatch: %v", err)
	}
	if err := resultRepo.PublishOfficialBatch(ctx, f.admin, batchID); err != nil {
		t.Fatalf("PublishOfficialBatch: %v", err)
	}
	return f
}

func (f *crossCheckFixture) identifier() admissions.ProgramIdentifier {
	return admissions.ProgramIdentifier{AcademicYear: 115, SchoolCode: f.school, ProgramCode: f.program}
}

func (f *crossCheckFixture) candidate(t *testing.T, number, name string) *CandidateNumber {
	t.Helper()
	ciphertext, err := f.cipher.Seal(number)
	if err != nil {
		t.Fatal(err)
	}
	hash, err := auth.LookupHash(f.key, number)
	if err != nil {
		t.Fatal(err)
	}
	candidate := &CandidateNumber{Ciphertext: ciphertext, LookupHash: hash, Last4: results.LastFour(number)}
	if name != "" {
		if candidate.NameCiphertext, err = f.cipher.Seal(name); err != nil {
			t.Fatal(err)
		}
	}
	return candidate
}

func (f *crossCheckFixture) newCorrection(t *testing.T, number, name, reason string) results.NewCorrection {
	t.Helper()
	candidate := f.candidate(t, number, name)
	return results.NewCorrection{CandidateNumberCiphertext: candidate.Ciphertext, CandidateNameCiphertext: candidate.NameCiphertext,
		LookupHash: candidate.LookupHash, Last4: candidate.Last4, Reason: reason}
}

func (f *crossCheckFixture) matchedResult(t *testing.T, applicationID uuid.UUID) (string, int) {
	t.Helper()
	var last4 string
	var inquiries int
	err := f.pool.QueryRow(f.ctx, `
		SELECT COALESCE((SELECT candidate_number_last4 FROM official_results WHERE application_id = $1), ''),
		       (SELECT count(*)::int FROM willingness_inquiries WHERE application_id = $1 AND inquiry_round = 'result_released')
	`, applicationID).Scan(&last4, &inquiries)
	if err != nil {
		t.Fatal(err)
	}
	return last4, inquiries
}

func (f *crossCheckFixture) assertAuditHasNoFullNumbers(t *testing.T) {
	t.Helper()
	var leaked int
	if err := f.pool.QueryRow(f.ctx, `
		SELECT count(*)::int FROM audit_log
		WHERE concat_ws(' ', before_data::text, after_data::text, reason) ~ '(A1234567|B7654321|C1112223|王小明|李大同)'
	`).Scan(&leaked); err != nil {
		t.Fatal(err)
	}
	if leaked != 0 {
		t.Fatalf("audit_log contains %d rows with full candidate data", leaked)
	}
}

func TestCreateConfirmedItemsStoresAndMatchesCandidateNumber(t *testing.T) {
	f := newCrossCheckFixture(t)
	student := dbtest.InsertStudent(t, f.ctx, f.pool)

	apps, err := f.apps.CreateConfirmedItems(f.ctx, student, []CreateItem{{Identifier: f.identifier(), Candidate: f.candidate(t, "A1234567", "王小明")}})
	if err != nil {
		t.Fatalf("CreateConfirmedItems: %v", err)
	}
	if len(apps) != 1 || apps[0].CandidateNumberLast4 == nil || *apps[0].CandidateNumberLast4 != "4567" || apps[0].PendingCorrection {
		t.Fatalf("unexpected applications: %#v", apps)
	}
	if last4, inquiries := f.matchedResult(t, apps[0].ID); last4 != "4567" || inquiries != 1 {
		t.Fatalf("match = %q / %d inquiries, want 4567 / 1", last4, inquiries)
	}
	var nameSet bool
	if err := f.pool.QueryRow(f.ctx, `SELECT candidate_name_ciphertext IS NOT NULL FROM applications WHERE id = $1`, apps[0].ID).Scan(&nameSet); err != nil || !nameSet {
		t.Fatalf("candidate name stored = %v, %v", nameSet, err)
	}

	// A failing item rolls back the whole batch, including earlier items.
	other := dbtest.InsertStudent(t, f.ctx, f.pool)
	dbtest.InsertPublishedProgram(t, f.ctx, f.pool, 115, f.school, "802")
	_, err = f.apps.CreateConfirmedItems(f.ctx, other, []CreateItem{
		{Identifier: admissions.ProgramIdentifier{AcademicYear: 115, SchoolCode: f.school, ProgramCode: "802"}, Candidate: f.candidate(t, "C1112223", "")},
		{Identifier: admissions.ProgramIdentifier{AcademicYear: 115, SchoolCode: f.school, ProgramCode: "999"}, Candidate: f.candidate(t, "C1112224", "")},
	})
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("partial batch error = %v, want ErrNotFound", err)
	}
	if list, err := f.apps.ListByAccount(f.ctx, other); err != nil || len(list) != 0 {
		t.Fatalf("rolled-back batch left %d applications (%v)", len(list), err)
	}
	f.assertAuditHasNoFullNumbers(t)
}

func TestCandidateNumberIsLockedOnceSet(t *testing.T) {
	f := newCrossCheckFixture(t)
	student := dbtest.InsertStudent(t, f.ctx, f.pool)

	withNumber, err := f.apps.CreateConfirmedItems(f.ctx, student, []CreateItem{{Identifier: f.identifier(), Candidate: f.candidate(t, "A1234567", "")}})
	if err != nil {
		t.Fatal(err)
	}
	c := f.candidate(t, "B7654321", "")
	err = f.results.SetCandidateNumber(f.ctx, student, withNumber[0].ID, c.Ciphertext, nil, false, c.LookupHash, c.Last4)
	if !errors.Is(err, results.ErrCandidateNumberLocked) {
		t.Fatalf("SetCandidateNumber on locked application = %v, want ErrCandidateNumberLocked", err)
	}

	// Legacy applications without a number may set it exactly once.
	legacyStudent := dbtest.InsertStudent(t, f.ctx, f.pool)
	legacy, err := f.apps.CreateConfirmed(f.ctx, legacyStudent, []admissions.ProgramIdentifier{f.identifier()})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.results.SetCandidateNumber(f.ctx, legacyStudent, legacy[0].ID, c.Ciphertext, nil, false, c.LookupHash, c.Last4); err != nil {
		t.Fatalf("first SetCandidateNumber: %v", err)
	}
	if last4, inquiries := f.matchedResult(t, legacy[0].ID); last4 != "4321" || inquiries != 1 {
		t.Fatalf("legacy match = %q / %d inquiries", last4, inquiries)
	}
	if err := f.results.SetCandidateNumber(f.ctx, legacyStudent, legacy[0].ID, c.Ciphertext, nil, false, c.LookupHash, c.Last4); !errors.Is(err, results.ErrCandidateNumberLocked) {
		t.Fatalf("second SetCandidateNumber = %v, want ErrCandidateNumberLocked", err)
	}
}

func TestDeleteApplication(t *testing.T) {
	f := newCrossCheckFixture(t)
	student := dbtest.InsertStudent(t, f.ctx, f.pool)
	dbtest.InsertPublishedProgram(t, f.ctx, f.pool, 115, f.school, "803")

	matched, err := f.apps.CreateConfirmedItems(f.ctx, student, []CreateItem{{Identifier: f.identifier(), Candidate: f.candidate(t, "A1234567", "")}})
	if err != nil {
		t.Fatal(err)
	}
	free, err := f.apps.CreateConfirmedItems(f.ctx, student, []CreateItem{{
		Identifier: admissions.ProgramIdentifier{AcademicYear: 115, SchoolCode: f.school, ProgramCode: "803"},
		Candidate:  f.candidate(t, "C1112223", ""),
	}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.results.CreateCorrection(f.ctx, student, free[0].ID, f.newCorrection(t, "C1112224", "", "typo")); err != nil {
		t.Fatalf("CreateCorrection: %v", err)
	}

	stranger := dbtest.InsertStudent(t, f.ctx, f.pool)
	if err := f.apps.Delete(f.ctx, stranger, free[0].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("stranger delete = %v, want ErrNotFound", err)
	}
	if err := f.apps.Delete(f.ctx, student, matched[0].ID); !errors.Is(err, ErrApplicationInUse) {
		t.Fatalf("matched delete = %v, want ErrApplicationInUse", err)
	}
	if err := f.apps.Delete(f.ctx, student, free[0].ID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if err := f.apps.Delete(f.ctx, student, free[0].ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("repeat delete = %v, want ErrNotFound", err)
	}
	var corrections, audits int
	if err := f.pool.QueryRow(f.ctx, `
		SELECT (SELECT count(*)::int FROM application_corrections WHERE application_id = $1),
		       (SELECT count(*)::int FROM audit_log WHERE action = 'delete' AND entity_type = 'application' AND entity_key = $2)
	`, free[0].ID, free[0].ID.String()).Scan(&corrections, &audits); err != nil {
		t.Fatal(err)
	}
	if corrections != 0 || audits != 1 {
		t.Fatalf("after delete: %d corrections, %d audit rows", corrections, audits)
	}
	list, err := f.apps.ListByAccount(f.ctx, student)
	if err != nil || len(list) != 1 || list[0].ID != matched[0].ID {
		t.Fatalf("remaining applications = %#v (%v)", list, err)
	}
}

func TestCandidateNumberCorrectionFlow(t *testing.T) {
	f := newCrossCheckFixture(t)
	student := dbtest.InsertStudent(t, f.ctx, f.pool)

	// The user typed a wrong number that matches nobody.
	apps, err := f.apps.CreateConfirmedItems(f.ctx, student, []CreateItem{{Identifier: f.identifier(), Candidate: f.candidate(t, "C1112223", "王小明")}})
	if err != nil {
		t.Fatal(err)
	}
	applicationID := apps[0].ID
	if last4, _ := f.matchedResult(t, applicationID); last4 != "" {
		t.Fatalf("wrong number unexpectedly matched %q", last4)
	}

	// Corrections need an existing number.
	legacyStudent := dbtest.InsertStudent(t, f.ctx, f.pool)
	dbtest.InsertPublishedProgram(t, f.ctx, f.pool, 115, f.school, "804")
	legacy, err := f.apps.CreateConfirmed(f.ctx, legacyStudent, []admissions.ProgramIdentifier{{AcademicYear: 115, SchoolCode: f.school, ProgramCode: "804"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.results.CreateCorrection(f.ctx, legacyStudent, legacy[0].ID, f.newCorrection(t, "B7654321", "", "typo")); !errors.Is(err, results.ErrCandidateNumberNotSet) {
		t.Fatalf("correction without number = %v, want ErrCandidateNumberNotSet", err)
	}
	stranger := dbtest.InsertStudent(t, f.ctx, f.pool)
	if _, err := f.results.CreateCorrection(f.ctx, stranger, applicationID, f.newCorrection(t, "B7654321", "", "typo")); !errors.Is(err, results.ErrNotFound) {
		t.Fatalf("stranger correction = %v, want ErrNotFound", err)
	}

	// Submit, then a second submit conflicts while the first is pending.
	correction, err := f.results.CreateCorrection(f.ctx, student, applicationID, f.newCorrection(t, "B7654321", "", "  typed the wrong number  "))
	if err != nil {
		t.Fatalf("CreateCorrection: %v", err)
	}
	if correction.Status != results.CorrectionStatusPending || correction.CandidateNumberLast4 != "4321" || correction.CandidateNameSet || correction.Reason != "typed the wrong number" {
		t.Fatalf("unexpected correction: %#v", correction)
	}
	if _, err := f.results.CreateCorrection(f.ctx, student, applicationID, f.newCorrection(t, "B7654321", "", "again")); !errors.Is(err, results.ErrCorrectionPending) {
		t.Fatalf("second correction = %v, want ErrCorrectionPending", err)
	}
	list, err := f.apps.ListByAccount(f.ctx, student)
	if err != nil || len(list) != 1 || !list[0].PendingCorrection {
		t.Fatalf("pending_correction not reported: %#v (%v)", list, err)
	}

	plain := dbtest.InsertAccount(t, f.ctx, f.pool, "")
	if _, err := f.results.ListAdminCorrections(f.ctx, plain, results.AdminCorrectionQuery{Status: "pending", Limit: 50}); !errors.Is(err, results.ErrAdminRequired) {
		t.Fatalf("non-admin list = %v, want ErrAdminRequired", err)
	}
	pending, err := f.results.ListAdminCorrections(f.ctx, f.admin, results.AdminCorrectionQuery{Status: "pending", Limit: 50})
	if err != nil || len(pending) != 1 || pending[0].ID != correction.ID || pending[0].ProgramIdentifier == "" || !strings.HasPrefix(pending[0].Username, "student-") {
		t.Fatalf("admin pending list = %#v (%v)", pending, err)
	}
	current, err := f.cipher.Open(pending[0].CurrentNumberCiphertext)
	if err != nil || current != "C1112223" {
		t.Fatalf("current number = %q (%v)", current, err)
	}

	// Approval applies the new number, keeps the old name, and re-matches.
	approved, err := f.results.ReviewCorrection(f.ctx, f.admin, correction.ID, results.CorrectionReviewInput{Approved: true})
	if err != nil {
		t.Fatalf("approve: %v", err)
	}
	if approved.Status != results.CorrectionStatusApproved || approved.ReviewedAt == nil {
		t.Fatalf("approved record = %#v", approved)
	}
	if current, err := f.cipher.Open(approved.CurrentNumberCiphertext); err != nil || current != "B7654321" {
		t.Fatalf("number after approval = %q (%v)", current, err)
	}
	if name, err := f.cipher.Open(approved.CurrentNameCiphertext); err != nil || name != "王小明" {
		t.Fatalf("name after approval = %q (%v)", name, err)
	}
	if last4, inquiries := f.matchedResult(t, applicationID); last4 != "4321" || inquiries != 1 {
		t.Fatalf("match after approval = %q / %d inquiries", last4, inquiries)
	}
	if _, err := f.results.ReviewCorrection(f.ctx, f.admin, correction.ID, results.CorrectionReviewInput{Approved: true}); !errors.Is(err, results.ErrInvalidStatus) {
		t.Fatalf("re-review = %v, want ErrInvalidStatus", err)
	}

	// Rejection keeps the current number and records the review reason.
	second, err := f.results.CreateCorrection(f.ctx, student, applicationID, f.newCorrection(t, "A1234567", "李大同", "still wrong"))
	if err != nil {
		t.Fatalf("second CreateCorrection: %v", err)
	}
	if !second.CandidateNameSet {
		t.Fatalf("candidate_name_set = false for named correction")
	}
	rejected, err := f.results.ReviewCorrection(f.ctx, f.admin, second.ID, results.CorrectionReviewInput{Approved: false, Reason: "number does not match the admission ticket"})
	if err != nil {
		t.Fatalf("reject: %v", err)
	}
	if rejected.Status != results.CorrectionStatusRejected || rejected.ReviewReason == nil {
		t.Fatalf("rejected record = %#v", rejected)
	}
	if current, err := f.cipher.Open(rejected.CurrentNumberCiphertext); err != nil || current != "B7654321" {
		t.Fatalf("number after rejection = %q (%v)", current, err)
	}
	history, err := f.results.ListCorrections(f.ctx, student, applicationID)
	if err != nil || len(history) != 2 || history[0].ID != second.ID || history[0].ReviewReason == nil || history[1].Status != results.CorrectionStatusApproved {
		t.Fatalf("user correction history = %#v (%v)", history, err)
	}
	if reviewed, err := f.results.ListAdminCorrections(f.ctx, f.admin, results.AdminCorrectionQuery{Status: "rejected", Limit: 50}); err != nil || len(reviewed) != 1 {
		t.Fatalf("admin rejected list = %d (%v)", len(reviewed), err)
	}
	f.assertAuditHasNoFullNumbers(t)
}
