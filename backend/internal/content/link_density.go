package content

import (
	"errors"
	"regexp"
	"unicode"
	"unicode/utf8"
)

// ErrLinkHeavy rejects a submission whose links outweigh its prose, the usual
// shape of link spam.
var ErrLinkHeavy = errors.New("submission is mostly links")

var (
	// Images (![alt](url)) are content, not outbound links: drop them first.
	markdownImagePattern = regexp.MustCompile(`!\[[^\]\n]*\]\([^)\n]*\)`)
	markdownLinkPattern  = regexp.MustCompile(`\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\s*\)`)
	referenceLinkPattern = regexp.MustCompile(`(?m)^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*<?(\S+?)>?(?:[ \t]+.*)?$`)
	bareURLPattern       = regexp.MustCompile(`(?i)\b(?:https?://|www\.)[^\s<>()\[\]]+`)
)

// LinkDensity measures a Markdown body: linkChars counts the characters of
// every link target, proseChars counts letters and digits outside of links
// (link text counts as prose). Images are ignored entirely.
func LinkDensity(body string) (linkChars, proseChars int) {
	text := markdownImagePattern.ReplaceAllString(body, " ")
	text = referenceLinkPattern.ReplaceAllStringFunc(text, func(match string) string {
		linkChars += utf8.RuneCountInString(referenceLinkPattern.FindStringSubmatch(match)[1])
		return " "
	})
	text = markdownLinkPattern.ReplaceAllStringFunc(text, func(match string) string {
		parts := markdownLinkPattern.FindStringSubmatch(match)
		linkChars += utf8.RuneCountInString(parts[2])
		return " " + parts[1] + " "
	})
	text = bareURLPattern.ReplaceAllStringFunc(text, func(match string) string {
		linkChars += utf8.RuneCountInString(match)
		return " "
	})
	for _, r := range text {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			proseChars++
		}
	}
	return linkChars, proseChars
}

// CheckLinkDensity returns ErrLinkHeavy when the link targets in body are
// longer than the prose around them.
func CheckLinkDensity(body string) error {
	linkChars, proseChars := LinkDensity(body)
	if linkChars > 0 && linkChars > proseChars {
		return ErrLinkHeavy
	}
	return nil
}
