//go:build integration

package accountarea

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"sta-backend/internal/auth"
	"sta-backend/internal/dbtest"
	"sta-backend/internal/notifications"
)

type accountAreaFixture struct {
	pool  *pgxpool.Pool
	mux   *http.ServeMux
	store *auth.PostgresStore
}

func newAccountAreaFixture(t *testing.T) *accountAreaFixture {
	t.Helper()
	pool := dbtest.Pool(t)
	store, err := auth.NewPostgresStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	cipher, _ := auth.NewFieldCipher(make([]byte, 32))
	authService, err := auth.NewService(store, cipher, make([]byte, 32), time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	handler, err := NewHandler(authService, pool)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)
	return &accountAreaFixture{pool: pool, mux: mux, store: store}
}

func (f *accountAreaFixture) token(t *testing.T, account uuid.UUID) string {
	t.Helper()
	value := "session-" + uuid.NewString()
	if _, err := f.store.CreateSession(context.Background(), account, auth.HashOpaqueToken(value), auth.HashOpaqueToken("csrf"), time.Now().Add(time.Hour), nil, nil); err != nil {
		t.Fatal(err)
	}
	return value
}

func (f *accountAreaFixture) do(method, path, bearer, body string) (int, map[string]any) {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if bearer != "" {
		request.Header.Set("Authorization", "Bearer "+bearer)
	}
	recorder := httptest.NewRecorder()
	f.mux.ServeHTTP(recorder, request)
	var decoded map[string]any
	_ = json.Unmarshal(recorder.Body.Bytes(), &decoded)
	return recorder.Code, decoded
}

func errorCode(body map[string]any) string {
	if e, ok := body["error"].(map[string]any); ok {
		code, _ := e["code"].(string)
		return code
	}
	return ""
}

func TestNotificationPreferencesAPI(t *testing.T) {
	f := newAccountAreaFixture(t)
	ctx := context.Background()
	account := dbtest.InsertAccount(t, ctx, f.pool, "")
	token := f.token(t, account)

	code, body := f.do(http.MethodGet, "/api/v1/notifications/preferences", token, "")
	if code != http.StatusOK {
		t.Fatalf("GET = %d %v", code, body)
	}
	data := body["data"].(map[string]any)
	channels := data["channels"].(map[string]any)
	if channels["email"] != true || channels["discord"] != false || data["discord_linked"] != false {
		t.Fatalf("default channels = %v", data)
	}
	kinds := data["kinds"].(map[string]any)
	if len(kinds) != len(notifications.KindDefinitions) {
		t.Fatalf("kinds = %v", kinds)
	}
	for key, want := range notifications.DefaultKinds() {
		if kinds[key] != want {
			t.Fatalf("default %s = %v", key, kinds[key])
		}
	}

	for _, invalid := range []string{
		`{"channels":{"email":true,"discord":false},"kinds":{"bogus":true}}`,
		`{"kinds":{}}`,
		`{"channels":{"email":true},"kinds":{}}`,
		`{"email_enabled":true,"kinds":{}}`,
	} {
		if code, body := f.do(http.MethodPut, "/api/v1/notifications/preferences", token, invalid); code != http.StatusBadRequest || errorCode(body) != "invalid_preferences" {
			t.Fatalf("PUT %s = %d %v", invalid, code, body)
		}
	}
	if code, body := f.do(http.MethodPut, "/api/v1/notifications/preferences", token, `{"channels":{"email":true,"discord":true},"kinds":{}}`); code != http.StatusBadRequest || errorCode(body) != "discord_not_linked" {
		t.Fatalf("PUT discord unlinked = %d %v", code, body)
	}
	code, body = f.do(http.MethodPut, "/api/v1/notifications/preferences", token, `{"channels":{"email":false,"discord":false},"kinds":{"forum_replies":false,"portfolio_likes":true}}`)
	if code != http.StatusOK {
		t.Fatalf("PUT = %d %v", code, body)
	}
	data = body["data"].(map[string]any)
	kinds = data["kinds"].(map[string]any)
	if data["channels"].(map[string]any)["email"] != false || kinds["forum_replies"] != false || kinds["portfolio_likes"] != true || kinds["support"] != true || len(kinds) != len(notifications.KindDefinitions) {
		t.Fatalf("PUT response = %v", data)
	}

	// Discord: an identity without a stored ID needs a rebind; linking it
	// clears that and allows the Discord channel.
	if _, err := f.pool.Exec(ctx, `INSERT INTO oauth_identities (account_id, provider, provider_subject_hash) VALUES ($1, 'discord', $2)`, account, []byte("subject-"+account.String())); err != nil {
		t.Fatal(err)
	}
	code, body = f.do(http.MethodGet, "/api/v1/auth/identities", token, "")
	items := body["data"].([]any)
	if code != http.StatusOK || len(items) != 1 || items[0].(map[string]any)["needs_rebind"] != true {
		t.Fatalf("identities = %d %v", code, body)
	}
	if _, err := f.pool.Exec(ctx, `INSERT INTO account_discord_links (account_id, discord_user_id_ciphertext, discord_user_id_hash) VALUES ($1, 'c', 'h')`, account); err != nil {
		t.Fatal(err)
	}
	_, body = f.do(http.MethodGet, "/api/v1/auth/identities", token, "")
	if body["data"].([]any)[0].(map[string]any)["needs_rebind"] != false {
		t.Fatalf("linked identities = %v", body)
	}
	code, body = f.do(http.MethodPut, "/api/v1/notifications/preferences", token, `{"channels":{"email":true,"discord":true},"kinds":{}}`)
	if code != http.StatusOK || body["data"].(map[string]any)["discord_linked"] != true || body["data"].(map[string]any)["channels"].(map[string]any)["discord"] != true {
		t.Fatalf("PUT discord linked = %d %v", code, body)
	}
	// Unbinding Discord removes the stored ID.
	if _, err := f.pool.Exec(ctx, `DELETE FROM oauth_identities WHERE account_id = $1 AND provider = 'discord'`, account); err != nil {
		t.Fatal(err)
	}
	_, body = f.do(http.MethodGet, "/api/v1/notifications/preferences", token, "")
	if body["data"].(map[string]any)["discord_linked"] != false {
		t.Fatalf("after unbind = %v", body)
	}
}

func TestPrivateProfileIsHidden(t *testing.T) {
	f := newAccountAreaFixture(t)
	ctx := context.Background()
	owner := dbtest.InsertAccount(t, ctx, f.pool, "hidden_person")
	other := dbtest.InsertAccount(t, ctx, f.pool, "")
	ownerToken, otherToken := f.token(t, owner), f.token(t, other)
	if code, body := f.do(http.MethodPut, "/api/v1/profile/privacy", ownerToken, `{"profile_visibility":"private","show_articles":true,"show_portfolio":true}`); code != http.StatusOK {
		t.Fatalf("PUT privacy = %d %v", code, body)
	}
	if _, err := f.pool.Exec(ctx, `UPDATE account_profiles SET profile_slug = 'hidden-slug' WHERE account_id = $1`, owner); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/v1/users/hidden_person/details", "/api/v1/users/hidden_person/experiences", "/api/v1/users/hidden_person/portfolio", "/api/v1/users/resolve?segment=hidden-slug"} {
		for _, bearer := range []string{"", otherToken} {
			if code, _ := f.do(http.MethodGet, path, bearer, ""); code != http.StatusNotFound {
				t.Fatalf("%s as %q = %d, want 404", path, bearer, code)
			}
		}
		if code, body := f.do(http.MethodGet, path, ownerToken, ""); code != http.StatusOK {
			t.Fatalf("%s as owner = %d %v", path, code, body)
		}
	}
	if code, _ := f.do(http.MethodPut, "/api/v1/profile/privacy", ownerToken, `{"profile_visibility":"secret","show_articles":true,"show_portfolio":true}`); code != http.StatusBadRequest {
		t.Fatalf("invalid visibility = %d", code)
	}
}
