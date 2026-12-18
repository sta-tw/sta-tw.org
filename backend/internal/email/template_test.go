package email

import (
	"strings"
	"testing"
)

func TestPasswordResetEmailUsesSiteBrandAndEscapesURLs(t *testing.T) {
	body := PasswordResetEmail(PasswordResetEmailData{
		LogoURL:  "https://sta.example/logo.svg",
		ResetURL: "https://sta.example/reset-password?token=SECRET&from=email",
	})

	for _, want := range []string{
		"#d9edbf",
		"#ffe184",
		"#363535",
		"特殊選才資源網",
		"重設你的密碼",
		"30 分鐘",
		"安全提醒",
		"https://sta.example/logo.svg",
		"https://sta.example/email-ornament.png",
		"reset-password?token=SECRET&amp;from=email",
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("PasswordResetEmail() missing %q", want)
		}
	}
}

func TestSecurityEmailCornerRadiusStaysSmall(t *testing.T) {
	body := PasswordResetEmail(PasswordResetEmailData{LogoURL: "https://sta.example/logo.svg", ResetURL: "https://sta.example/r"})
	for _, banned := range []string{"border-radius:16px", "border-radius:24px", "border-radius:32px", "border-radius:999px"} {
		if strings.Contains(body, banned) {
			t.Fatalf("email uses oversized corner radius %q", banned)
		}
	}
}

func TestPasswordResetEmailWithoutLogoHasNoImages(t *testing.T) {
	body := PasswordResetEmail(PasswordResetEmailData{ResetURL: "https://sta.example/reset-password"})

	if !strings.Contains(body, "S.T.A<span") {
		t.Fatal("PasswordResetEmail() did not render the text brand")
	}
	if strings.Contains(body, "<img ") {
		t.Fatal("PasswordResetEmail() rendered an image without a logo URL")
	}
}

func TestLinklessEmailsOmitButtonAndFallback(t *testing.T) {
	body := InfoEmail("帳號申請已收到", []string{"我們已收到你的申請。"})
	for _, banned := range []string{"按鈕無法使用", "<a "} {
		if strings.Contains(body, banned) {
			t.Fatalf("InfoEmail() unexpectedly contains %q", banned)
		}
	}
}

func TestEmailOrnamentURLFollowsLogoLocation(t *testing.T) {
	if got := emailOrnamentURL("https://sta-tw.org/logo.svg"); got != "https://sta-tw.org/email-ornament.png" {
		t.Fatalf("emailOrnamentURL() = %q", got)
	}
	if got := emailOrnamentURL(""); got != "" {
		t.Fatalf("emailOrnamentURL(\"\") = %q, want empty", got)
	}
	if got := emailOrnamentURL("https://sta-tw.org/other.png"); got != "" {
		t.Fatalf("emailOrnamentURL(other) = %q, want empty", got)
	}
}
