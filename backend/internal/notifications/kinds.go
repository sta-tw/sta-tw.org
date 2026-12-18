package notifications

import (
	"encoding/json"
	"errors"
)

// Notification kinds a user can switch on or off. Account-security mail
// (email verification, activation, password reset) is not a kind and is never
// filtered by preferences.
const (
	KindVerificationOpen     = "verification_open"
	KindSavedProgramSchedule = "saved_program_schedule"
	KindWillingness          = "willingness"
	KindSupport              = "support"
	KindPortfolioViews       = "portfolio_views"
	KindPortfolioLikes       = "portfolio_likes"
	KindExperienceViews      = "experience_views"
	KindExperienceReactions  = "experience_reactions"
	KindForumReplies         = "forum_replies"
	KindForumMentions        = "forum_mentions"
	KindContentReview        = "content_review"
)

// KindDefinition describes one preference kind.
type KindDefinition struct {
	Key     string `json:"key"`
	Group   string `json:"group"`
	Label   string `json:"label"`
	Default bool   `json:"default"`
}

// KindDefinitions is the preference whitelist in display order.
var KindDefinitions = []KindDefinition{
	{Key: KindVerificationOpen, Group: "personal", Label: "下一屆特選生身分開放申請", Default: false},
	{Key: KindSavedProgramSchedule, Group: "personal", Label: "已儲存的簡章校系開放／截止報名", Default: false},
	{Key: KindWillingness, Group: "personal", Label: "交叉查榜填寫、錄取通知", Default: true},
	{Key: KindSupport, Group: "personal", Label: "客服回覆", Default: true},
	{Key: KindContentReview, Group: "personal", Label: "文章與備審的審核結果", Default: true},
	{Key: KindPortfolioViews, Group: "interaction", Label: "你的交換／公開備審達到 100、500 及 1000 次瀏覽", Default: false},
	{Key: KindPortfolioLikes, Group: "interaction", Label: "有人按讚你的交換／公開備審", Default: false},
	{Key: KindExperienceViews, Group: "interaction", Label: "你的文章達到 100、500 及 1000 次瀏覽", Default: false},
	{Key: KindExperienceReactions, Group: "interaction", Label: "有人按讚你的文章", Default: false},
	{Key: KindForumReplies, Group: "interaction", Label: "有人在你的論壇貼文留言", Default: true},
	{Key: KindForumMentions, Group: "interaction", Label: "有人在論壇提及你", Default: true},
}

var ErrInvalidPreferences = errors.New("notification preferences are invalid")

// KindDefault reports the default for a preference kind and whether the kind
// is on the whitelist.
func KindDefault(kind string) (bool, bool) {
	for _, definition := range KindDefinitions {
		if definition.Key == kind {
			return definition.Default, true
		}
	}
	return false, false
}

// IsPreferenceKind reports whether kind is a user-controllable notification.
func IsPreferenceKind(kind string) bool {
	_, ok := KindDefault(kind)
	return ok
}

// DefaultKinds returns every kind set to its default.
func DefaultKinds() map[string]bool {
	out := make(map[string]bool, len(KindDefinitions))
	for _, definition := range KindDefinitions {
		out[definition.Key] = definition.Default
	}
	return out
}

// MergeKinds returns the complete kind map: stored overrides for whitelisted
// kinds on top of the defaults. Unknown stored keys (from older clients) are
// ignored.
func MergeKinds(stored map[string]bool) map[string]bool {
	out := DefaultKinds()
	for key, value := range stored {
		if _, ok := out[key]; ok {
			out[key] = value
		}
	}
	return out
}

// DecodeStoredKinds parses the notification_preferences.kinds JSONB column.
// Non-boolean values are ignored so a malformed row falls back to defaults.
func DecodeStoredKinds(raw []byte) map[string]bool {
	stored := map[string]bool{}
	if len(raw) == 0 {
		return MergeKinds(stored)
	}
	var loose map[string]any
	if err := json.Unmarshal(raw, &loose); err != nil {
		return MergeKinds(stored)
	}
	for key, value := range loose {
		if b, ok := value.(bool); ok {
			stored[key] = b
		}
	}
	return MergeKinds(stored)
}

// ValidateKinds rejects any key outside the whitelist.
func ValidateKinds(input map[string]bool) error {
	for key := range input {
		if !IsPreferenceKind(key) {
			return ErrInvalidPreferences
		}
	}
	return nil
}

// Preferences is one account's resolved delivery settings.
type Preferences struct {
	EmailEnabled   bool
	DiscordEnabled bool
	Kinds          map[string]bool
}

// DefaultPreferences applies when an account has no preferences row.
func DefaultPreferences() Preferences {
	return Preferences{EmailEnabled: true, DiscordEnabled: false, Kinds: DefaultKinds()}
}

// KindEnabled reports whether kind should be delivered at all.
func (p Preferences) KindEnabled(kind string) bool {
	if value, ok := p.Kinds[kind]; ok {
		return value
	}
	value, _ := KindDefault(kind)
	return value
}
