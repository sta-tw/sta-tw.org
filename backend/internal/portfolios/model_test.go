package portfolios

import (
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func validInput() SaveInput {
	return SaveInput{
		AcademicYear: 115,
		SchoolName:   " 國立清華大學 ",
		ProgramName:  "藝術學院學士班",
		Visibility:   VisibilityExchange,
		Items:        []ItemInput{{Name: " 自傳 "}},
	}
}

func TestNormalizeSaveInput(t *testing.T) {
	input, err := NormalizeSaveInput(validInput())
	if err != nil {
		t.Fatalf("valid input rejected: %v", err)
	}
	if input.SchoolName != "國立清華大學" || input.Items[0].Name != "自傳" {
		t.Fatalf("input was not trimmed: %+v", input)
	}

	nilID := uuid.Nil
	cases := map[string]func(*SaveInput){
		"year too small":      func(i *SaveInput) { i.AcademicYear = 99 },
		"year too large":      func(i *SaveInput) { i.AcademicYear = 1000 },
		"blank school":        func(i *SaveInput) { i.SchoolName = "  " },
		"long program":        func(i *SaveInput) { i.ProgramName = strings.Repeat("系", 101) },
		"unknown visibility":  func(i *SaveInput) { i.Visibility = "friends" },
		"no items":            func(i *SaveInput) { i.Items = nil },
		"too many items":      func(i *SaveInput) { i.Items = make([]ItemInput, MaxItems+1) },
		"blank item name":     func(i *SaveInput) { i.Items[0].Name = " " },
		"long item name":      func(i *SaveInput) { i.Items[0].Name = strings.Repeat("字", 26) },
		"control in name":     func(i *SaveInput) { i.Items[0].Name = "自\x00傳" },
		"nil item identifier": func(i *SaveInput) { i.Items[0].ID = &nilID },
	}
	for name, mutate := range cases {
		input := validInput()
		input.Items = append([]ItemInput(nil), input.Items...)
		mutate(&input)
		if _, err := NormalizeSaveInput(input); !errors.Is(err, ErrValidation) {
			t.Errorf("%s: error = %v, want ErrValidation", name, err)
		}
	}

	input = validInput()
	input.Items[0].Name = strings.Repeat("字", 25)
	if _, err := NormalizeSaveInput(input); err != nil {
		t.Fatalf("25-rune item name rejected: %v", err)
	}
}

func TestParseFileField(t *testing.T) {
	for field, want := range map[string]int{"file:0": 0, "file:9": 9} {
		got, ok := ParseFileField(field)
		if !ok || got != want {
			t.Errorf("ParseFileField(%q) = %d, %v", field, got, ok)
		}
	}
	for _, field := range []string{"file", "file:", "file:10", "file:-1", "file:01", "file:a", "File:1", "payload"} {
		if _, ok := ParseFileField(field); ok {
			t.Errorf("ParseFileField(%q) accepted", field)
		}
	}
}

func TestPlanItems(t *testing.T) {
	kept := uuid.New()
	fresh := uuid.New()
	newID := func() uuid.UUID { return fresh }
	existing := map[uuid.UUID]bool{kept: true}

	plan, err := PlanItems([]ItemInput{{ID: &kept, Name: "自傳"}, {Name: "讀書計畫"}}, existing, map[int]bool{1: true}, newID)
	if err != nil {
		t.Fatalf("PlanItems: %v", err)
	}
	if !plan[0].Existing || plan[0].ID != kept || plan[0].FileIndex != -1 {
		t.Fatalf("kept item plan = %+v", plan[0])
	}
	if plan[1].Existing || plan[1].ID != fresh || plan[1].FileIndex != 1 {
		t.Fatalf("new item plan = %+v", plan[1])
	}

	unknown := uuid.New()
	invalid := map[string]struct {
		items []ItemInput
		files map[int]bool
	}{
		"new item without file":  {[]ItemInput{{Name: "自傳"}}, nil},
		"unknown item id":        {[]ItemInput{{ID: &unknown, Name: "自傳"}}, nil},
		"duplicate item id":      {[]ItemInput{{ID: &kept, Name: "a"}, {ID: &kept, Name: "b"}}, nil},
		"file for missing index": {[]ItemInput{{ID: &kept, Name: "a"}}, map[int]bool{1: true}},
	}
	for name, tc := range invalid {
		if _, err := PlanItems(tc.items, existing, tc.files, newID); !errors.Is(err, ErrValidation) {
			t.Errorf("%s: error = %v, want ErrValidation", name, err)
		}
	}
}

func TestCheckPDFUpload(t *testing.T) {
	for _, declared := range []string{"application/pdf; charset=binary", "", "application/octet-stream"} {
		if err := CheckPDFUpload("自傳.PDF", declared); err != nil {
			t.Fatalf("valid PDF with type %q rejected: %v", declared, err)
		}
	}
	for _, tc := range [][2]string{
		{"cv.docx", "application/pdf"},
		{"cv.pdf", "image/png"},
		{"cv", "application/pdf"},
	} {
		if err := CheckPDFUpload(tc[0], tc[1]); err == nil {
			t.Errorf("CheckPDFUpload(%q, %q) accepted", tc[0], tc[1])
		}
	}
	if !HasPDFSignature([]byte("%PDF-1.7")) || HasPDFSignature([]byte("%PDF")) || HasPDFSignature([]byte("PK\x03\x04x")) {
		t.Fatal("HasPDFSignature mismatch")
	}
}

func TestCanView(t *testing.T) {
	owner := uuid.New()
	viewer := uuid.New()
	base := Access{OwnerAccountID: owner, Visibility: VisibilityPublic, ReviewStatus: StatusApproved, AuthorActive: true}

	if !CanView(base, uuid.Nil, false) {
		t.Fatal("approved public portfolio hidden from anonymous viewer")
	}
	exchange := base
	exchange.Visibility = VisibilityExchange
	if CanView(exchange, viewer, false) {
		t.Fatal("exchange portfolio visible to ineligible viewer")
	}
	if !CanView(exchange, viewer, true) {
		t.Fatal("exchange portfolio hidden from eligible viewer")
	}
	private := base
	private.Visibility = VisibilityPrivate
	private.ReviewStatus = StatusDraft
	if CanView(private, viewer, true) {
		t.Fatal("private portfolio visible to another account")
	}
	if !CanView(private, owner, false) {
		t.Fatal("owner cannot see own private portfolio")
	}
	for _, status := range []string{StatusDraft, StatusPendingReview, StatusRejected} {
		pending := base
		pending.ReviewStatus = status
		if CanView(pending, viewer, true) {
			t.Fatalf("%s portfolio visible to another account", status)
		}
	}
	inactive := base
	inactive.AuthorActive = false
	if CanView(inactive, viewer, true) {
		t.Fatal("portfolio of inactive author visible")
	}
	if CanView(Access{Visibility: VisibilityPrivate, ReviewStatus: StatusDraft}, uuid.Nil, true) {
		t.Fatal("anonymous viewer matched an ownerless portfolio")
	}
}

func TestSearchTerms(t *testing.T) {
	terms, err := SearchTerms("  臺大  資工 ")
	if err != nil {
		t.Fatal(err)
	}
	if len(terms) != 2 || terms[0] != "台大" || terms[1] != "資工" {
		t.Fatalf("terms = %q", terms)
	}
	if terms, err := SearchTerms(""); err != nil || len(terms) != 0 {
		t.Fatalf("empty query = %q, %v", terms, err)
	}
	if _, err := SearchTerms(strings.Repeat("a ", 11)); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("too many terms error = %v", err)
	}
	if _, err := SearchTerms(strings.Repeat("字", MaxQueryLength+1)); !errors.Is(err, ErrInvalidQuery) {
		t.Fatalf("long query error = %v", err)
	}
}

func TestParseAdminQuery(t *testing.T) {
	query, err := ParseAdminQuery("", "", "")
	if err != nil || query.Status != StatusPendingReview || query.Limit != 50 || query.Offset != 0 {
		t.Fatalf("default query = %+v, %v", query, err)
	}
	query, err = ParseAdminQuery("approved", "100", "20")
	if err != nil || query.Status != StatusApproved || query.Limit != 100 || query.Offset != 20 {
		t.Fatalf("explicit query = %+v, %v", query, err)
	}
	for _, args := range [][3]string{{"published", "", ""}, {"", "0", ""}, {"", "101", ""}, {"", "x", ""}, {"", "", "-1"}} {
		if _, err := ParseAdminQuery(args[0], args[1], args[2]); !errors.Is(err, ErrInvalidQuery) {
			t.Errorf("ParseAdminQuery(%q) error = %v", args, err)
		}
	}
}

func TestNormalizeReview(t *testing.T) {
	if _, err := NormalizeReview(ReviewInput{Approved: false, Reason: "  "}); !errors.Is(err, ErrValidation) {
		t.Fatalf("rejection without reason error = %v", err)
	}
	if _, err := NormalizeReview(ReviewInput{Approved: false, Reason: strings.Repeat("字", MaxReasonLength+1)}); !errors.Is(err, ErrValidation) {
		t.Fatalf("long reason error = %v", err)
	}
	review, err := NormalizeReview(ReviewInput{Approved: true, Reason: "nice"})
	if err != nil || review.Reason != "" {
		t.Fatalf("approval = %+v, %v", review, err)
	}
	review, err = NormalizeReview(ReviewInput{Approved: false, Reason: " 缺少自傳 "})
	if err != nil || review.Reason != "缺少自傳" {
		t.Fatalf("rejection = %+v, %v", review, err)
	}
}

func TestStorageKey(t *testing.T) {
	account, portfolio, item, object := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	want := "portfolios/" + account.String() + "/" + portfolio.String() + "/" + item.String() + "/" + object.String()
	if got := StorageKey(account, portfolio, item, object); got != want {
		t.Fatalf("StorageKey = %q, want %q", got, want)
	}
}
