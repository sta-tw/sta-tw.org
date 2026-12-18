package admissions

import (
	"errors"
	"testing"
)

func TestCountContributionRequiresEvidence(t *testing.T) {
	input := validCountContribution()
	err := input.NormalizeAndValidate()
	if !errors.Is(err, ErrContributionEvidenceRequired) {
		t.Fatalf("NormalizeAndValidate() error = %v, want evidence required", err)
	}
}

func TestManualCountContributionAcceptsEvidence(t *testing.T) {
	input := validCountContribution()
	input.ProgramRows = []ContributionProgramRow{{ProgramName: "測試", People: 12}}
	input.Files = []ContributionFile{{Purpose: ContributionFileEvidence}}

	if err := input.NormalizeAndValidate(); err != nil {
		t.Fatalf("NormalizeAndValidate() error = %v", err)
	}
	if input.DataText != "測試 系 12 人" {
		t.Fatalf("DataText = %q, want normalized manual row", input.DataText)
	}
}

func TestUploadedCountContributionRequiresSeparateEvidence(t *testing.T) {
	input := validCountContribution()
	input.Files = []ContributionFile{
		{Purpose: ContributionFileData},
		{Purpose: ContributionFileEvidence},
	}

	if err := input.NormalizeAndValidate(); err != nil {
		t.Fatalf("NormalizeAndValidate() error = %v", err)
	}

	input.Files = []ContributionFile{{Purpose: ContributionFileData}}
	if err := input.NormalizeAndValidate(); !errors.Is(err, ErrContributionEvidenceRequired) {
		t.Fatalf("NormalizeAndValidate() error = %v, want evidence required", err)
	}
}

func TestCountContributionRejectsMixedManualAndUploadedData(t *testing.T) {
	input := validCountContribution()
	input.ProgramRows = []ContributionProgramRow{{ProgramName: "測試", People: 12}}
	input.Files = []ContributionFile{
		{Purpose: ContributionFileData},
		{Purpose: ContributionFileEvidence},
	}

	if err := input.NormalizeAndValidate(); !errors.Is(err, ErrInvalidContribution) {
		t.Fatalf("NormalizeAndValidate() error = %v, want invalid contribution", err)
	}
}

func validCountContribution() ContributionInput {
	return ContributionInput{
		Email:        "student@example.com",
		AcademicYear: 116,
		Category:     ContributionApplicants,
		SchoolName:   "測試大學",
	}
}
