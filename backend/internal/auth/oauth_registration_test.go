package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestOAuthRegistrationCookieExpiryAndTampering(t *testing.T) {
	cipher, _ := NewFieldCipher(make([]byte, 32))
	s, _ := NewService(newFakeAuthStore(), cipher, make([]byte, 32), time.Hour, false)
	now := time.Now()
	s.now = func() time.Time { return now }
	token, err := s.newOAuthRegistration("discord", "123", "person@example.com")
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.openOAuthRegistration(token)
	if err != nil || p.Email != "person@example.com" {
		t.Fatalf("profile = %#v, %v", p, err)
	}
	if _, err = s.openOAuthRegistration(token[:len(token)/2]); err == nil {
		t.Fatal("accepted modified cookie")
	}
	s.now = func() time.Time { return now.Add(16 * time.Minute) }
	if _, err = s.openOAuthRegistration(token); err == nil {
		t.Fatal("accepted expired cookie")
	}
}
func TestDiscordRoleLookupFailsClosed(t *testing.T) {
	cipher, _ := NewFieldCipher(make([]byte, 32))
	s, _ := NewService(newFakeAuthStore(), cipher, make([]byte, 32), time.Hour, false)
	s.ConfigureDiscordOAuthBot("test-token")
	for _, tc := range []struct {
		status     int
		body       string
		want, fail bool
	}{{200, `{"roles":["1482421093829578753"]}`, true, false}, {200, `{"roles":[]}`, false, false}, {404, `{}`, false, false}, {403, `{}`, false, true}, {200, `invalid`, false, true}} {
		s.oauthHTTPClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if r.Header.Get("Authorization") != "Bot test-token" {
				t.Error("missing bot authorization")
			}
			return jsonResponse(tc.status, tc.body), nil
		})}
		got, err := s.discordRoleVerified(context.Background(), "123")
		if got != tc.want || (err != nil) != tc.fail {
			t.Fatalf("status %d: got %v, %v", tc.status, got, err)
		}
	}
}
func TestOAuthStartUsesBrowserStateAndLoginScopes(t *testing.T) {
	cipher, _ := NewFieldCipher(make([]byte, 32))
	s, _ := NewService(newFakeAuthStore(), cipher, make([]byte, 32), time.Hour, false)
	err := s.ConfigureOAuth("google", OAuthProviderSettings{ClientID: "id", ClientSecret: "secret", RedirectURL: "https://example.test/callback", AuthURL: "https://provider.test/authorize", TokenURL: "https://provider.test/token", UserInfoURL: "https://provider.test/userinfo", Scopes: []string{"openid", "email", "profile", CalendarScope}})
	if err != nil {
		t.Fatal(err)
	}
	h, _ := NewHandler(s, nil)
	mux := http.NewServeMux()
	h.RegisterRoutes(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("GET", "/api/v1/auth/oauth/google/start", nil))
	if rec.Code != http.StatusFound {
		t.Fatalf("start: %d", rec.Code)
	}
	u, _ := url.Parse(rec.Header().Get("Location"))
	if strings.Contains(u.Query().Get("scope"), CalendarScope) {
		t.Fatal("login requested calendar")
	}
	cookie := findCookie(rec.Result().Cookies(), "sta_oauth_state_google")
	if cookie == nil || !cookie.HttpOnly || cookie.Value != u.Query().Get("state") {
		t.Fatal("state not browser bound")
	}
	callback := httptest.NewRecorder()
	mux.ServeHTTP(callback, httptest.NewRequest("GET", "/api/v1/auth/oauth/google/callback?state="+url.QueryEscape(cookie.Value)+"&code=x", nil))
	if callback.Header().Get("Location") != "/login?oauth_error=1" {
		t.Fatal("accepted callback without browser cookie")
	}
}
