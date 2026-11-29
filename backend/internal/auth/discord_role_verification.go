package auth

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

const defaultDiscordAPIBaseURL = "https://discord.com/api/v10"

type discordAcademicRole struct {
	RoleID       string `json:"role_id"`
	RoleName     string `json:"role_name"`
	AcademicYear int    `json:"academic_year"`
}

type discordRoleVerificationCheck struct {
	Source       string
	LookupStatus string
	Roles        []discordAcademicRole
	ErrorCode    string
	CheckedAt    time.Time
}

type discordRoleVerificationStore interface {
	ApplyDiscordRoleVerification(context.Context, uuid.UUID, discordRoleVerificationCheck) error
}

type discordLinkStore interface {
	UpsertDiscordLink(ctx context.Context, accountID uuid.UUID, userIDCiphertext, userIDHash []byte) error
}

func (s *Service) discordAPIURL(path string) string {
	base := s.discordAPIBaseURL
	if base == "" {
		base = defaultDiscordAPIBaseURL
	}
	return base + path
}

// DiscordDirectMessagesConfigured reports whether a bot token is available for
// Discord role lookups and direct-message notifications.
func (s *Service) DiscordDirectMessagesConfigured() bool {
	return s.discordOAuthBotToken != ""
}

// afterDiscordOAuth stores the encrypted Discord user ID and re-checks the
// annual academic role. Neither step can fail the bind or login.
func (s *Service) afterDiscordOAuth(ctx context.Context, accountID uuid.UUID, subject, source string) {
	if linkStore, ok := s.store.(discordLinkStore); ok {
		ciphertext, err := s.emailCipher.Seal(subject)
		if err == nil {
			err = linkStore.UpsertDiscordLink(ctx, accountID, ciphertext, s.lookupHasher.Hash(subject))
		}
		if err != nil {
			slog.ErrorContext(ctx, "Discord link could not be saved", "account_id", accountID, "error", err)
		}
	}
	s.recordDiscordRoleVerification(ctx, accountID, subject, source)
}

func (s *Service) recordDiscordRoleVerification(ctx context.Context, accountID uuid.UUID, subject, source string) {
	verificationStore, ok := s.store.(discordRoleVerificationStore)
	if !ok {
		return
	}
	lookupCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	roles, errorCode := s.detectDiscordAcademicRoles(lookupCtx, subject)
	check := discordRoleVerificationCheck{
		Source:    source,
		Roles:     roles,
		CheckedAt: s.now().UTC(),
	}
	if errorCode != "" {
		check.LookupStatus = "lookup_failed"
		check.ErrorCode = errorCode
		check.Roles = nil
		slog.WarnContext(ctx, "Discord role check after OAuth failed", "account_id", accountID, "source", source, "code", errorCode)
	} else if len(roles) == 0 {
		check.LookupStatus = "no_role"
	} else {
		check.LookupStatus = "matched"
	}
	if err := verificationStore.ApplyDiscordRoleVerification(ctx, accountID, check); err != nil {
		slog.ErrorContext(ctx, "Discord role verification result could not be saved", "account_id", accountID, "error", err)
	}
}

func (s *Service) detectDiscordAcademicRoles(ctx context.Context, subject string) ([]discordAcademicRole, string) {
	if s.discordOAuthBotToken == "" {
		return nil, "not_configured"
	}
	if subject == "" {
		return nil, "invalid_subject"
	}
	for _, c := range subject {
		if c < '0' || c > '9' {
			return nil, "invalid_subject"
		}
	}

	memberRequest, err := http.NewRequestWithContext(ctx, http.MethodGet, s.discordAPIURL("/guilds/"+discordGuild+"/members/"+subject), nil)
	if err != nil {
		return nil, "request_failed"
	}
	memberRequest.Header.Set("Authorization", "Bot "+s.discordOAuthBotToken)
	memberRequest.Header.Set("Accept", "application/json")
	memberResponse, err := s.oauthHTTPClient.Do(memberRequest)
	if err != nil {
		return nil, "request_failed"
	}
	defer memberResponse.Body.Close()
	if memberResponse.StatusCode == http.StatusNotFound {
		return nil, ""
	}
	if memberResponse.StatusCode != http.StatusOK {
		return nil, fmt.Sprintf("http_status_%d", memberResponse.StatusCode)
	}
	var member struct {
		Roles []string `json:"roles"`
	}
	if err := json.NewDecoder(io.LimitReader(memberResponse.Body, 1<<20)).Decode(&member); err != nil {
		return nil, "invalid_response"
	}
	if len(member.Roles) == 0 {
		return nil, ""
	}

	rolesRequest, err := http.NewRequestWithContext(ctx, http.MethodGet, s.discordAPIURL("/guilds/"+discordGuild+"/roles"), nil)
	if err != nil {
		return nil, "request_failed"
	}
	rolesRequest.Header.Set("Authorization", "Bot "+s.discordOAuthBotToken)
	rolesRequest.Header.Set("Accept", "application/json")
	rolesResponse, err := s.oauthHTTPClient.Do(rolesRequest)
	if err != nil {
		return nil, "request_failed"
	}
	defer rolesResponse.Body.Close()
	if rolesResponse.StatusCode != http.StatusOK {
		return nil, fmt.Sprintf("http_status_%d", rolesResponse.StatusCode)
	}
	var guildRoles []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	if err := json.NewDecoder(io.LimitReader(rolesResponse.Body, 1<<20)).Decode(&guildRoles); err != nil {
		return nil, "invalid_response"
	}

	memberRoleIDs := make(map[string]struct{}, len(member.Roles))
	for _, roleID := range member.Roles {
		memberRoleIDs[roleID] = struct{}{}
	}
	matched := make([]discordAcademicRole, 0, 2)
	for _, role := range guildRoles {
		if _, ok := memberRoleIDs[role.ID]; !ok {
			continue
		}
		year, ok := discordAcademicYearFromRoleName(role.Name)
		if !ok {
			continue
		}
		matched = append(matched, discordAcademicRole{RoleID: role.ID, RoleName: role.Name, AcademicYear: year})
	}
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].AcademicYear != matched[j].AcademicYear {
			return matched[i].AcademicYear < matched[j].AcademicYear
		}
		return matched[i].RoleID < matched[j].RoleID
	})
	return matched, ""
}

// discordAcademicYearFromRoleName parses "{three-digit year} 特選生".
func discordAcademicYearFromRoleName(name string) (int, bool) {
	const suffix = " 特選生"
	name = strings.TrimSpace(name)
	if !strings.HasSuffix(name, suffix) {
		return 0, false
	}
	yearText := strings.TrimSuffix(name, suffix)
	if len(yearText) != 3 {
		return 0, false
	}
	for _, c := range yearText {
		if c < '0' || c > '9' {
			return 0, false
		}
	}
	year, err := strconv.Atoi(yearText)
	return year, err == nil && year >= 100 && year <= 999
}

// discordRoleTarget maps matched roles to the identity they grant: the
// current academic year makes a current student, any earlier year a senior.
func discordRoleTarget(roles []discordAcademicRole, currentYear int) string {
	for _, role := range roles {
		if role.AcademicYear == currentYear {
			return "student"
		}
	}
	return "senior"
}
