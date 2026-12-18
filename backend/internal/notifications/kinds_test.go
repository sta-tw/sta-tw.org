package notifications

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"sta-backend/internal/auth"
)

func TestKindWhitelistAndDefaults(t *testing.T) {
	want := map[string]bool{
		"verification_open": false, "saved_program_schedule": false, "willingness": true, "support": true, "content_review": true,
		"portfolio_views": false, "portfolio_likes": false, "experience_views": false,
		"experience_reactions": false, "forum_replies": true, "forum_mentions": true,
	}
	got := DefaultKinds()
	if len(got) != len(want) || len(KindDefinitions) != len(want) {
		t.Fatalf("kinds = %v, want %v", got, want)
	}
	for key, value := range want {
		if got[key] != value {
			t.Errorf("default %s = %v, want %v", key, got[key], value)
		}
		if !IsPreferenceKind(key) {
			t.Errorf("%s is not whitelisted", key)
		}
	}
	for _, kind := range []string{"email_verification", "password_reset", "system", ""} {
		if IsPreferenceKind(kind) {
			t.Errorf("%q must not be a preference kind", kind)
		}
	}
	for _, definition := range KindDefinitions {
		if definition.Group != "personal" && definition.Group != "interaction" {
			t.Errorf("%s group = %q", definition.Key, definition.Group)
		}
	}
}

func TestMergeAndValidateKinds(t *testing.T) {
	merged := DecodeStoredKinds([]byte(`{"forum_replies":false,"verification_open":true,"legacy_kind":false,"support":"nope"}`))
	if merged["forum_replies"] || !merged["verification_open"] || !merged["support"] || !merged["willingness"] {
		t.Fatalf("merged = %v", merged)
	}
	if _, ok := merged["legacy_kind"]; ok {
		t.Fatal("unknown stored kind leaked into merged preferences")
	}
	if got := DecodeStoredKinds(nil); len(got) != len(KindDefinitions) {
		t.Fatalf("empty stored kinds = %v", got)
	}
	if err := ValidateKinds(map[string]bool{"forum_replies": true}); err != nil {
		t.Fatalf("ValidateKinds(valid) = %v", err)
	}
	if err := ValidateKinds(map[string]bool{"bogus": true}); !errors.Is(err, ErrInvalidPreferences) {
		t.Fatalf("ValidateKinds(unknown) = %v", err)
	}
	prefs := Preferences{Kinds: map[string]bool{}}
	if !prefs.KindEnabled(KindSupport) || prefs.KindEnabled(KindPortfolioLikes) {
		t.Fatal("KindEnabled must fall back to defaults")
	}
}

func TestTaipeiDateMath(t *testing.T) {
	// 16:30 UTC is already 00:30 the next day in Taipei.
	now := time.Date(2026, 11, 29, 16, 30, 0, 0, time.UTC)
	today, closing := SavedProgramDates(now)
	if got := today.Format("2006-01-02"); got != "2026-11-30" {
		t.Fatalf("today = %s", got)
	}
	if got := closing.Format("2006-01-02"); got != "2026-12-03" {
		t.Fatalf("closing = %s", got)
	}
	// 15:59 UTC is still 23:59 the same day; month rollover for closing.
	today, closing = SavedProgramDates(time.Date(2026, 1, 29, 15, 59, 0, 0, time.UTC))
	if today.Format("2006-01-02") != "2026-01-29" || closing.Format("2006-01-02") != "2026-02-01" {
		t.Fatalf("today/closing = %s/%s", today, closing)
	}
}

func TestSavedProgramMessage(t *testing.T) {
	date := time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)
	title, key := SavedProgramMessage("116-001-023", "國立測試大學", "資訊工程學系", "網路報名", 2, "closing", date)
	if title != "國立測試大學 資訊工程學系 網路報名 將於 2026-12-03 截止" {
		t.Fatalf("title = %q", title)
	}
	if key != "saved_program_schedule:116-001-023:2:closing:2026-12-03" {
		t.Fatalf("key = %q", key)
	}
	title, key = SavedProgramMessage("116-001-023", "國立測試大學", "資訊工程學系", "網路報名", 2, "open", date)
	if !strings.HasSuffix(title, "網路報名 今天開始") || !strings.Contains(key, ":open:") {
		t.Fatalf("open title/key = %q / %q", title, key)
	}
	title, _, key = VerificationOpenMessage(117)
	if title != "117 學年度特選生身分開放申請" || key != "verification_open:117" {
		t.Fatalf("verification message = %q / %q", title, key)
	}
}

func TestValidLinkAndDiscordContent(t *testing.T) {
	for link, want := range map[string]bool{
		"": true, "/forum/?thread=1": true, "//evil.test": false, "https://evil.test": false, "/a\nb": false,
	} {
		if ValidLink(link) != want {
			t.Errorf("ValidLink(%q) != %v", link, want)
		}
	}
	content := DiscordMessageContent("標題", strings.Repeat("字", 3000), "https://sta.test/x")
	if utf8.RuneCountInString(content) > 2000 || !strings.HasPrefix(content, "**標題**\n") {
		t.Fatalf("content length = %d", utf8.RuneCountInString(content))
	}
}

func TestClassifyDiscordStatus(t *testing.T) {
	for status, permanent := range map[int]bool{403: true, 400: true, 404: true, 429: false, 500: false, 502: false} {
		if ClassifyDiscordStatus(status) != permanent {
			t.Errorf("status %d permanent != %v", status, permanent)
		}
	}
}

func TestHTTPDiscordDMSender(t *testing.T) {
	var calls []string
	status := http.StatusOK
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls = append(calls, r.Method+" "+r.URL.Path)
		if r.Header.Get("Authorization") != "Bot token" {
			t.Errorf("authorization header = %q", r.Header.Get("Authorization"))
		}
		switch r.URL.Path {
		case "/users/@me/channels":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["recipient_id"] != "123456789012345678" {
				t.Errorf("recipient = %q", body["recipient_id"])
			}
			_, _ = w.Write([]byte(`{"id":"999"}`))
		case "/channels/999/messages":
			if status != http.StatusOK {
				w.Header().Set("Retry-After", "7")
				w.WriteHeader(status)
				return
			}
			_, _ = w.Write([]byte(`{"id":"1"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	sender, err := NewHTTPDiscordDMSender("token")
	if err != nil {
		t.Fatal(err)
	}
	sender.WithBaseURL(server.URL)
	if err := sender.SendDirectMessage(context.Background(), "123456789012345678", "hi"); err != nil {
		t.Fatalf("send = %v", err)
	}
	if len(calls) != 2 {
		t.Fatalf("calls = %v", calls)
	}
	status = http.StatusForbidden
	var sendErr *DiscordSendError
	if err := sender.SendDirectMessage(context.Background(), "123456789012345678", "hi"); !errors.As(err, &sendErr) || !sendErr.Permanent {
		t.Fatalf("403 err = %v", err)
	}
	status = http.StatusTooManyRequests
	if err := sender.SendDirectMessage(context.Background(), "123456789012345678", "hi"); !errors.As(err, &sendErr) || sendErr.Permanent || sendErr.RetryAfter != 7*time.Second {
		t.Fatalf("429 err = %v", err)
	}
	if err := sender.SendDirectMessage(context.Background(), "not-a-snowflake", "hi"); !errors.As(err, &sendErr) || !sendErr.Permanent {
		t.Fatalf("invalid id err = %v", err)
	}
}

type fakeDMStore struct {
	tasks  []DiscordDMTask
	sent   []uuid.UUID
	failed map[uuid.UUID]bool
}

func (s *fakeDMStore) ClaimDiscordDMs(context.Context, int) ([]DiscordDMTask, error) {
	return s.tasks, nil
}
func (s *fakeDMStore) MarkDiscordDMSent(_ context.Context, id uuid.UUID) error {
	s.sent = append(s.sent, id)
	return nil
}
func (s *fakeDMStore) MarkDiscordDMFailed(_ context.Context, id uuid.UUID, _ string, permanent bool, _ time.Duration) error {
	s.failed[id] = permanent
	return nil
}

type fakeDMSender struct{ err error }

func (s fakeDMSender) SendDirectMessage(context.Context, string, string) error { return s.err }

func TestDiscordDMWorkerMarksOutcomes(t *testing.T) {
	cipher, err := auth.NewFieldCipher(bytesKey(32))
	if err != nil {
		t.Fatal(err)
	}
	recipient, _ := cipher.Seal("123")
	payload, _ := cipher.Seal(`{"content":"hello"}`)
	unlinked := DiscordDMTask{ID: uuid.New(), PayloadCiphertext: payload}
	linked := DiscordDMTask{ID: uuid.New(), PayloadCiphertext: payload, RecipientCiphertext: recipient}
	store := &fakeDMStore{tasks: []DiscordDMTask{unlinked, linked}, failed: map[uuid.UUID]bool{}}
	worker := &DiscordDMWorker{Store: store, Sender: fakeDMSender{}, Cipher: cipher}
	if err := worker.ProcessOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if permanent, ok := store.failed[unlinked.ID]; !ok || !permanent {
		t.Fatal("unlinked row must fail permanently")
	}
	if len(store.sent) != 1 || store.sent[0] != linked.ID {
		t.Fatalf("sent = %v", store.sent)
	}
	store = &fakeDMStore{tasks: []DiscordDMTask{linked}, failed: map[uuid.UUID]bool{}}
	worker.Store = store
	worker.Sender = fakeDMSender{err: &DiscordSendError{Status: 503}}
	_ = worker.ProcessOnce(context.Background())
	if permanent, ok := store.failed[linked.ID]; !ok || permanent {
		t.Fatal("5xx must be retried")
	}
}
