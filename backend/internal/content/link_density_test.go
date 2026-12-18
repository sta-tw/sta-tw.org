package content

import (
	"errors"
	"strings"
	"testing"
)

func TestCheckLinkDensity(t *testing.T) {
	prose := strings.Repeat("這是一段正常的心得內容，描述準備特殊選才的過程。", 4)
	cases := []struct {
		name string
		body string
		want error
	}{
		{"plain prose", prose, nil},
		{"prose with a link", prose + "\n參考 [簡章](https://example.com/brochure.pdf)", nil},
		{"images are not links", "心得\n\n![圖](https://i.imgur.com/" + strings.Repeat("a", 200) + ".png)", nil},
		{"bare link spam", "看這裡 https://spam.example/a https://spam.example/b https://spam.example/c", ErrLinkHeavy},
		{"markdown link spam", "[點我](https://spam.example/" + strings.Repeat("x", 40) + ") [再點](https://spam.example/y)", ErrLinkHeavy},
		{"reference link spam", "好文\n\n[a]: https://spam.example/" + strings.Repeat("z", 40), ErrLinkHeavy},
	}
	for _, tc := range cases {
		if got := CheckLinkDensity(tc.body); !errors.Is(got, tc.want) && got != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}
