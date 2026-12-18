package admissions

import "testing"

func TestAdmissionProgramsCacheKeySeparatesAllYearsMode(t *testing.T) {
	query := ProgramQuery{SchoolCode: "001", Search: "國文", Limit: 100, Offset: 200}
	defaultKey := admissionProgramsCacheKey(query)
	query.AllYears = true
	allYearsKey := admissionProgramsCacheKey(query)
	if defaultKey == allYearsKey {
		t.Fatalf("default and all-years queries share cache key %q", defaultKey)
	}
}
