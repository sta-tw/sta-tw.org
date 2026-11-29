package content

import (
	"regexp"
	"strings"
)

// MaxMentions caps how many accounts one post can notify.
const MaxMentions = 10

var (
	mentionPattern   = regexp.MustCompile(`@([A-Za-z0-9_.-]{3,64})`)
	fencedCodeBlock  = regexp.MustCompile("(?s)```.*?(```|$)")
	inlineCodeSpan   = regexp.MustCompile("`[^`\n]*`")
	mentionBoundary  = regexp.MustCompile(`[A-Za-z0-9_.@-]`)
	mentionNameRegex = regexp.MustCompile(`^[A-Za-z0-9_.-]{3,32}$`)
)

// ParseMentions returns the distinct lower-cased usernames mentioned as
// "@name" in text, in order of first appearance and at most MaxMentions.
// Code spans and fenced code blocks are ignored, as are email addresses
// (an "@" preceded by a username character) and names longer than 32.
// Trailing dots are treated as sentence punctuation.
func ParseMentions(text string) []string {
	text = fencedCodeBlock.ReplaceAllString(text, " ")
	text = inlineCodeSpan.ReplaceAllString(text, " ")
	seen := make(map[string]struct{})
	out := make([]string, 0)
	for _, match := range mentionPattern.FindAllStringSubmatchIndex(text, -1) {
		start, end := match[0], match[1]
		if start > 0 && mentionBoundary.MatchString(text[start-1:start]) {
			continue
		}
		if end < len(text) && mentionBoundary.MatchString(text[end:end+1]) {
			continue
		}
		name := strings.TrimRight(text[match[2]:match[3]], ".")
		if !mentionNameRegex.MatchString(name) {
			continue
		}
		name = strings.ToLower(name)
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}
		out = append(out, name)
		if len(out) == MaxMentions {
			break
		}
	}
	return out
}
