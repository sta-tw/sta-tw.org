package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestDiscordAcademicYearFromRoleName(t *testing.T) {
	for name, want := range map[string]int{"116 特選生": 116, " 115 特選生 ": 115, "116特選生": 0, "1160 特選生": 0, "abc 特選生": 0, "116 學生": 0} {
		year, ok := discordAcademicYearFromRoleName(name)
		if (want == 0) == ok || (ok && year != want) {
			t.Errorf("discordAcademicYearFromRoleName(%q) = %d, %v", name, year, ok)
		}
	}
}

func TestDiscordRoleTarget(t *testing.T) {
	current := []discordAcademicRole{{AcademicYear: 115}, {AcademicYear: 116}}
	if got := discordRoleTarget(current, 116); got != "student" {
		t.Fatalf("current-year role = %s", got)
	}
	if got := discordRoleTarget([]discordAcademicRole{{AcademicYear: 114}}, 116); got != "senior" {
		t.Fatalf("earlier-year role = %s", got)
	}
}

func TestDetectDiscordAcademicRoles(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/guilds/" + discordGuild + "/members/111111111111111111":
			_, _ = w.Write([]byte(`{"roles":["r116","r-other","r115"]}`))
		case "/guilds/" + discordGuild + "/members/222222222222222222":
			w.WriteHeader(http.StatusNotFound)
		case "/guilds/" + discordGuild + "/members/333333333333333333":
			w.WriteHeader(http.StatusInternalServerError)
		case "/guilds/" + discordGuild + "/roles":
			_, _ = w.Write([]byte(`[{"id":"r116","name":"116 特選生"},{"id":"r115","name":"115 特選生"},{"id":"r-other","name":"管理員"},{"id":"r117","name":"117 特選生"}]`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	service := &Service{discordOAuthBotToken: "token", discordAPIBaseURL: server.URL, oauthHTTPClient: server.Client()}
	roles, code := service.detectDiscordAcademicRoles(context.Background(), "111111111111111111")
	if code != "" || len(roles) != 2 || roles[0].AcademicYear != 115 || roles[1].AcademicYear != 116 {
		t.Fatalf("roles = %+v, code = %q", roles, code)
	}
	if roles, code := service.detectDiscordAcademicRoles(context.Background(), "222222222222222222"); code != "" || len(roles) != 0 {
		t.Fatalf("non-member = %+v, %q", roles, code)
	}
	if _, code := service.detectDiscordAcademicRoles(context.Background(), "333333333333333333"); code != "http_status_500" {
		t.Fatalf("server error code = %q", code)
	}
	if _, code := service.detectDiscordAcademicRoles(context.Background(), "../x"); code != "invalid_subject" {
		t.Fatalf("invalid subject code = %q", code)
	}
	unconfigured := &Service{}
	if _, code := unconfigured.detectDiscordAcademicRoles(context.Background(), "1"); code != "not_configured" {
		t.Fatalf("unconfigured code = %q", code)
	}
}
