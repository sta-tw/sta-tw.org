package contentviews

import (
	"reflect"
	"testing"
)

func TestCrossedThresholds(t *testing.T) {
	cases := []struct {
		before, after int
		want          []int
	}{
		{98, 99, []int{}},
		{99, 100, []int{100}},
		{100, 101, []int{}},
		{499, 500, []int{500}},
		{999, 1000, []int{1000}},
		{0, 1000, []int{100, 500, 1000}},
		{1000, 1001, []int{}},
	}
	for _, tc := range cases {
		if got := CrossedThresholds(tc.before, tc.after); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("CrossedThresholds(%d, %d) = %v, want %v", tc.before, tc.after, got, tc.want)
		}
	}
}

func TestDecide(t *testing.T) {
	cases := []struct {
		name                                   string
		signedIn, accountRow, anonIPRow, anyIP bool
		want                                   Action
	}{
		{"signed in, already counted", true, true, true, true, ActionNone},
		{"signed in, claims anonymous IP row", true, false, true, true, ActionClaim},
		{"signed in, IP used only by another account", true, false, false, true, ActionInsert},
		{"signed in, new", true, false, false, false, ActionInsert},
		{"anonymous, IP already counted", false, false, false, true, ActionNone},
		{"anonymous, new", false, false, false, false, ActionInsert},
	}
	for _, tc := range cases {
		if got := Decide(tc.signedIn, tc.accountRow, tc.anonIPRow, tc.anyIP); got != tc.want {
			t.Errorf("%s: Decide = %v, want %v", tc.name, got, tc.want)
		}
	}
}
