// Command email-preview renders every production email template to
// standalone HTML files without connecting to SMTP or starting the API.
package main

import (
	"encoding/base64"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"sta-backend/internal/email"
)

func main() {
	outputDir := flag.String(
		"out",
		"temporary-console/email-previews",
		"output directory, relative to the backend directory",
	)
	baseURL := flag.String("base-url", "https://sta-tw.org", "base URL used in the preview links")
	logoPath := flag.String("logo", "../frontend/public/logo.svg", "path to the existing SVG logo")
	flag.Parse()

	logo, err := os.ReadFile(*logoPath)
	if err != nil {
		fail("read logo", err)
	}
	logoURL := "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString(logo)
	base := strings.TrimRight(strings.TrimSpace(*baseURL), "/")

	previews := map[string]string{
		"password-reset": email.PasswordResetEmail(email.PasswordResetEmailData{
			LogoURL: logoURL, ResetURL: base + "/reset-password?token=preview-token",
		}),
		"account-activation": email.AccountActivationEmail(email.AccountActivationEmailData{
			LogoURL: logoURL, SetURL: base + "/reset-password?token=preview-token",
		}),
		"account-approved": email.ApprovedAccountActivationEmail(email.AccountActivationEmailData{
			LogoURL: logoURL, SetURL: base + "/reset-password?token=preview-token",
		}),
		"email-verification": email.EmailVerificationEmail(email.EmailVerificationEmailData{
			LogoURL: logoURL, VerifyURL: base + "/verify-email?token=preview-token",
		}),
		"notification": email.NotificationEmail(
			logoURL,
			"交叉查榜結果已公布",
			"國立臺灣大學 資訊工程學系 已公布第二階段結果，請到交叉查榜填寫報到意願。",
			base+"/account/results/",
		),
		"info": email.InfoEmail("帳號申請已收到", []string{
			"我們已收到你的帳號申請，審核通常需要一到三個工作天。",
			"審核結果會寄到這個信箱。",
		}),
	}

	if err := os.MkdirAll(*outputDir, 0o755); err != nil {
		fail("create preview directory", err)
	}
	for name, body := range previews {
		path := filepath.Join(*outputDir, name+".html")
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			fail("write preview", err)
		}
		fmt.Printf("email preview written to %s\n", path)
	}
}

func fail(action string, err error) {
	fmt.Fprintf(os.Stderr, "email-preview: %s: %v\n", action, err)
	os.Exit(1)
}
