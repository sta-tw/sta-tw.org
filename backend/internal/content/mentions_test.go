package content

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

func TestParseMentions(t *testing.T) {
	cases := []struct {
		text string
		want []string
	}{
		{"hi @Alice and @bob_2.", []string{"alice", "bob_2"}},
		{"mail me at someone@example.com", []string{}},
		{"@ab is too short, @abc is fine", []string{"abc"}},
		{"duplicate @carol @CAROL", []string{"carol"}},
		{"`@inline` and ```\n@fenced\n``` but @real", []string{"real"}},
		{"中文@dave 後面", []string{"dave"}},
		{"@" + strings.Repeat("a", 33), []string{}},
		{"@" + strings.Repeat("a", 32), []string{strings.Repeat("a", 32)}},
		{"x@@eve", []string{}},
	}
	for _, tc := range cases {
		got := ParseMentions(tc.text)
		if !reflect.DeepEqual(got, tc.want) {
			t.Errorf("ParseMentions(%q) = %v, want %v", tc.text, got, tc.want)
		}
	}
	var many strings.Builder
	for i := 0; i < 15; i++ {
		fmt.Fprintf(&many, "@user%02d ", i)
	}
	if got := ParseMentions(many.String()); len(got) != MaxMentions {
		t.Fatalf("mentions capped at %d, got %d", MaxMentions, len(got))
	}
}
