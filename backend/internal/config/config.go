package config

import (
	"encoding/base64"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	defaultHTTPAddr         = ":8080"
	defaultMaxJSONBodyBytes = int64(2 << 20)
	defaultShutdownTimeout  = 10 * time.Second
	defaultAllowedOrigin    = "http://localhost:3000"
	productionEnvironment   = "production"
	developmentEnvironment  = "development"
)

// Config contains process-level configuration. Secrets and provider credentials
// must be injected through a secret manager or environment variables, never
// committed to the repository.
type Config struct {
	Environment            string
	HTTPAddr               string
	AllowedOrigins         []string
	DatabaseURL            string
	RabbitMQURL            string
	RabbitMQExchange       string
	RabbitMQExtractQueue   string
	RabbitMQResultQueue    string
	ObjectStorageEndpoint  string
	ObjectStorageAccessKey string
	ObjectStorageSecretKey string
	ObjectStorageBucket    string
	ObjectStorageUseSSL    bool
	// ObjectStoragePublicEndpoint, when set, is the host presigned download
	// URLs are signed against instead of ObjectStorageEndpoint. The internal
	// endpoint (a docker-network service name) is unreachable from a
	// browser, so a publicly routable host — reverse-proxied to the same
	// MinIO instance — is required for any link handed to a client.
	ObjectStoragePublicEndpoint     string
	ObjectStoragePublicUseSSL       bool
	ClamAVAddress                   string
	RequireFileScan                 bool
	DiscordChatWebhookSecret        string
	TelegramChatWebhookSecret       string
	DiscordChatBotToken             string
	DiscordOAuthBotToken            string
	DiscordChatChannelID            string
	DiscordCommunityInviteCode      string
	SupportEmail                    string
	SupportEmailWebhookSecret       string
	DiscordSupportWebhookSecret     string
	DiscordSupportBotToken          string
	DiscordSupportGuildID           string
	DiscordSupportCategoryID        string
	DiscordSupportArchiveCategoryID string
	DiscordSupportRoleID            string
	// DiscordMailBotToken posts/reads the per-mail-route forum threads (see
	// internal/mailroutes, internal/emailinquiries, internal/discordmail) —
	// kept separate from DiscordChatBotToken/DiscordSupportBotToken, which
	// belong to unrelated existing Discord integrations.
	DiscordMailBotToken                     string
	DiscordMailApplicationPublicKey         string
	DiscordMailGuildID                      string
	DiscordMailForumCategoryID              string
	TelegramBotToken                        string
	TelegramChatID                          string
	TelegramCrossCheckToken                 string
	TelegramCrossCheckAllowTestProvisioning bool
	// Account-application review: people without a usable school email apply
	// by emailing account@<mail hostname>; a pending request is posted to
	// this Telegram group, and approve/reject buttons call back into the API
	// using AccountApplicationReviewToken.
	TelegramAccountApplicationChatID int64
	AccountApplicationReviewToken    string
	AccountApplicationMailToken      string
	// MailDomain is the deterministic Message-ID domain for account
	// applications (see accountapplications.Service.messageIDFor) — must
	// match STA_MAIL_HOSTNAME used by the postfix compose service.
	MailDomain                  string
	BrochureDiscoveryAgentToken string
	ExtractionServiceToken      string
	SMTPHost                    string
	SMTPPort                    int
	SMTPUsername                string
	SMTPPassword                string
	SMTPFrom                    string
	SMTPUseTLS                  bool
	SMTPAllowInsecure           bool
	PublicBaseURL               string
	TurnstileSecret             string
	TurnstileHostname           string
	MeilisearchURL              string
	MeilisearchKey              string
	// RedisURL, when empty, disables Redis-backed distributed rate limiting
	// and caching — services fall back to local-only limiting and uncached
	// reads (fine for single-replica dev/test; required in production, see
	// the production-required-vars check below).
	RedisURL           string
	RequireAdminMFA    bool
	AdminMFAGrantTTL   time.Duration
	EmailEncryptionKey []byte
	LookupHMACKey      []byte
	// LookupHMACSecondaryKeys are retired lookup-HMAC keys kept for reads while
	// STA_LOOKUP_HMAC_KEY is being rotated. Format:
	// STA_LOOKUP_HMAC_SECONDARY_KEYS="<base64>,<base64>".
	LookupHMACSecondaryKeys [][]byte
	// FieldEncryptionKeys, when set, turns FieldCipher into a rotating keyring.
	// Format: STA_FIELD_ENCRYPTION_KEYS="1:<base64>,2:<base64>" and
	// STA_FIELD_ENCRYPTION_PRIMARY_VERSION="2". EmailEncryptionKey stays the
	// legacy (unversioned) read key.
	FieldEncryptionKeys           map[byte][]byte
	FieldEncryptionPrimaryVersion byte
	SessionTTL                    time.Duration
	GoogleOAuth                   OAuthProviderConfig
	DiscordOAuth                  OAuthProviderConfig
	MaxJSONBodyBytes              int64
	ShutdownTimeout               time.Duration
	EnableDebugResponses          bool
	CookieSecure                  bool
	// CookieDomain, when set, is attached to the session/CSRF cookies so
	// they're also sent to subdomains (e.g. grafana.sta-tw.org's
	// forward_auth gate needs the same session cookie the main site set).
	// Derived from PublicBaseURL's host in production; blank elsewhere,
	// which preserves today's default "this exact host only" behavior.
	CookieDomain string

	// OTLP tracing. OTelExporterEndpoint blank disables the exporter and the
	// request path keeps the dependency-free traceparent propagation.
	OTelExporterEndpoint string
	OTelExporterInsecure bool
	OTelServiceName      string
	OTelSampleRatio      float64
}

type OAuthProviderConfig struct {
	ClientID     string
	ClientSecret string
	RedirectURL  string
}

func Load() (Config, error) {
	config := Config{
		Environment:                             valueOrDefault("STA_ENV", developmentEnvironment),
		HTTPAddr:                                valueOrDefault("STA_HTTP_ADDR", defaultHTTPAddr),
		AllowedOrigins:                          splitCSV(valueOrDefault("STA_ALLOWED_ORIGINS", defaultAllowedOrigin)),
		DatabaseURL:                             strings.TrimSpace(os.Getenv("STA_DATABASE_URL")),
		RabbitMQURL:                             strings.TrimSpace(os.Getenv("STA_RABBITMQ_URL")),
		RabbitMQExchange:                        valueOrDefault("STA_RABBITMQ_EXCHANGE", "sta.events"),
		RabbitMQExtractQueue:                    valueOrDefault("STA_RABBITMQ_EXTRACT_QUEUE", "sta.admissions.extract"),
		RabbitMQResultQueue:                     valueOrDefault("STA_RABBITMQ_RESULT_QUEUE", "sta.admissions.extracted"),
		ObjectStorageEndpoint:                   strings.TrimSpace(os.Getenv("STA_OBJECT_STORAGE_ENDPOINT")),
		ObjectStorageAccessKey:                  strings.TrimSpace(os.Getenv("STA_OBJECT_STORAGE_ACCESS_KEY")),
		ObjectStorageSecretKey:                  strings.TrimSpace(os.Getenv("STA_OBJECT_STORAGE_SECRET_KEY")),
		ObjectStorageBucket:                     valueOrDefault("STA_OBJECT_STORAGE_BUCKET", "sta-private"),
		ObjectStorageUseSSL:                     strings.EqualFold(strings.TrimSpace(os.Getenv("STA_OBJECT_STORAGE_USE_SSL")), "true"),
		ObjectStoragePublicEndpoint:             strings.TrimSpace(os.Getenv("STA_OBJECT_STORAGE_PUBLIC_ENDPOINT")),
		ObjectStoragePublicUseSSL:               !strings.EqualFold(strings.TrimSpace(os.Getenv("STA_OBJECT_STORAGE_PUBLIC_USE_SSL")), "false"),
		ClamAVAddress:                           strings.TrimSpace(os.Getenv("STA_CLAMAV_ADDRESS")),
		RequireFileScan:                         false,
		DiscordChatWebhookSecret:                strings.TrimSpace(os.Getenv("STA_DISCORD_CHAT_WEBHOOK_SECRET")),
		TelegramChatWebhookSecret:               strings.TrimSpace(os.Getenv("STA_TELEGRAM_CHAT_WEBHOOK_SECRET")),
		DiscordChatBotToken:                     strings.TrimSpace(os.Getenv("STA_DISCORD_CHAT_BOT_TOKEN")),
		DiscordOAuthBotToken:                    strings.TrimSpace(os.Getenv("STA_DISCORD_OAUTH_BOT_TOKEN")),
		DiscordChatChannelID:                    strings.TrimSpace(os.Getenv("STA_DISCORD_CHAT_CHANNEL_ID")),
		DiscordCommunityInviteCode:              valueOrDefault("STA_DISCORD_COMMUNITY_INVITE_CODE", "3XAvXnG4rx"),
		SupportEmail:                            strings.TrimSpace(os.Getenv("STA_SUPPORT_EMAIL")),
		SupportEmailWebhookSecret:               strings.TrimSpace(os.Getenv("STA_SUPPORT_EMAIL_WEBHOOK_SECRET")),
		DiscordSupportWebhookSecret:             strings.TrimSpace(os.Getenv("STA_DISCORD_SUPPORT_WEBHOOK_SECRET")),
		DiscordSupportBotToken:                  strings.TrimSpace(os.Getenv("STA_DISCORD_SUPPORT_BOT_TOKEN")),
		DiscordSupportGuildID:                   strings.TrimSpace(os.Getenv("STA_DISCORD_SUPPORT_GUILD_ID")),
		DiscordSupportCategoryID:                strings.TrimSpace(os.Getenv("STA_DISCORD_SUPPORT_CATEGORY_ID")),
		DiscordSupportArchiveCategoryID:         strings.TrimSpace(os.Getenv("STA_DISCORD_SUPPORT_ARCHIVE_CATEGORY_ID")),
		DiscordSupportRoleID:                    strings.TrimSpace(os.Getenv("STA_DISCORD_SUPPORT_ROLE_ID")),
		DiscordMailBotToken:                     strings.TrimSpace(os.Getenv("STA_DISCORD_MAIL_BOT_TOKEN")),
		DiscordMailApplicationPublicKey:         strings.TrimSpace(os.Getenv("STA_DISCORD_MAIL_APPLICATION_PUBLIC_KEY")),
		DiscordMailGuildID:                      strings.TrimSpace(os.Getenv("STA_DISCORD_MAIL_GUILD_ID")),
		DiscordMailForumCategoryID:              strings.TrimSpace(os.Getenv("STA_DISCORD_MAIL_FORUM_CATEGORY_ID")),
		TelegramBotToken:                        strings.TrimSpace(os.Getenv("STA_TELEGRAM_BOT_TOKEN")),
		TelegramChatID:                          strings.TrimSpace(os.Getenv("STA_TELEGRAM_CHAT_ID")),
		TelegramCrossCheckToken:                 strings.TrimSpace(os.Getenv("STA_TELEGRAM_CROSS_CHECK_TOKEN")),
		TelegramCrossCheckAllowTestProvisioning: strings.EqualFold(strings.TrimSpace(os.Getenv("STA_TELEGRAM_CROSS_CHECK_ALLOW_TEST_PROVISIONING")), "true"),
		AccountApplicationReviewToken:           strings.TrimSpace(os.Getenv("STA_ACCOUNT_APPLICATION_REVIEW_TOKEN")),
		AccountApplicationMailToken:             strings.TrimSpace(os.Getenv("STA_ACCOUNT_APPLICATION_MAIL_TOKEN")),
		MailDomain:                              valueOrDefault("STA_MAIL_HOSTNAME", "mail.sta-tw.org"),
		BrochureDiscoveryAgentToken:             strings.TrimSpace(os.Getenv("STA_BROCHURE_DISCOVERY_AGENT_TOKEN")),
		ExtractionServiceToken:                  firstNonEmptyEnv("STA_EXTRACTION_SERVICE_TOKEN", "STA_EXTERNAL_INGESTION_TOKEN"),
		SMTPHost:                                strings.TrimSpace(os.Getenv("STA_SMTP_HOST")),
		SMTPUsername:                            strings.TrimSpace(os.Getenv("STA_SMTP_USERNAME")),
		SMTPPassword:                            os.Getenv("STA_SMTP_PASSWORD"),
		SMTPFrom:                                strings.TrimSpace(os.Getenv("STA_SMTP_FROM")),
		SMTPUseTLS:                              !strings.EqualFold(strings.TrimSpace(os.Getenv("STA_SMTP_USE_TLS")), "false"),
		PublicBaseURL:                           strings.TrimRight(strings.TrimSpace(os.Getenv("STA_PUBLIC_BASE_URL")), "/"),
		TurnstileSecret:                         strings.TrimSpace(os.Getenv("STA_TURNSTILE_SECRET")),
		TurnstileHostname:                       strings.TrimSpace(os.Getenv("STA_TURNSTILE_HOSTNAME")),
		MeilisearchURL:                          strings.TrimSpace(os.Getenv("STA_MEILISEARCH_URL")),
		MeilisearchKey:                          strings.TrimSpace(os.Getenv("STA_MEILISEARCH_KEY")),
		RedisURL:                                strings.TrimSpace(os.Getenv("STA_REDIS_URL")),
		RequireAdminMFA:                         false,
		MaxJSONBodyBytes:                        defaultMaxJSONBodyBytes,
		ShutdownTimeout:                         defaultShutdownTimeout,
		SessionTTL:                              30 * 24 * time.Hour,
		EnableDebugResponses:                    false,
		CookieSecure:                            false,
	}

	var err error
	if config.EmailEncryptionKey, err = decodeKey("STA_EMAIL_ENCRYPTION_KEY"); err != nil {
		return Config{}, err
	}
	if config.LookupHMACKey, err = decodeKey("STA_LOOKUP_HMAC_KEY"); err != nil {
		return Config{}, err
	}
	if config.LookupHMACSecondaryKeys, err = decodeKeyList("STA_LOOKUP_HMAC_SECONDARY_KEYS"); err != nil {
		return Config{}, err
	}

	config.OTelExporterEndpoint = firstNonEmptyEnv("STA_OTEL_EXPORTER_OTLP_ENDPOINT", "OTEL_EXPORTER_OTLP_ENDPOINT")
	config.OTelExporterInsecure = strings.EqualFold(strings.TrimSpace(os.Getenv("STA_OTEL_EXPORTER_OTLP_INSECURE")), "true")
	config.OTelServiceName = firstNonEmptyEnv("STA_OTEL_SERVICE_NAME", "OTEL_SERVICE_NAME")
	config.OTelSampleRatio = 1.0
	if raw := strings.TrimSpace(os.Getenv("STA_OTEL_TRACES_SAMPLER_RATIO")); raw != "" {
		parsed, parseErr := strconv.ParseFloat(raw, 64)
		if parseErr != nil || parsed < 0 || parsed > 1 {
			return Config{}, fmt.Errorf("STA_OTEL_TRACES_SAMPLER_RATIO must be a number in [0,1]")
		}
		config.OTelSampleRatio = parsed
	}
	if config.FieldEncryptionKeys, config.FieldEncryptionPrimaryVersion, err = decodeKeyRing(); err != nil {
		return Config{}, err
	}
	config.GoogleOAuth = oauthProviderFromEnv("STA_GOOGLE_CLIENT_ID", "STA_GOOGLE_CLIENT_SECRET", "STA_GOOGLE_REDIRECT_URL")
	config.DiscordOAuth = oauthProviderFromEnv("STA_DISCORD_CLIENT_ID", "STA_DISCORD_CLIENT_SECRET", "STA_DISCORD_REDIRECT_URL")
	if config.DiscordSupportBotToken == "" {
		config.DiscordSupportBotToken = config.DiscordChatBotToken
	}

	if raw := strings.TrimSpace(os.Getenv("STA_MAX_JSON_BODY_BYTES")); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || parsed <= 0 {
			return Config{}, fmt.Errorf("STA_MAX_JSON_BODY_BYTES must be a positive integer")
		}
		config.MaxJSONBodyBytes = parsed
	}

	if raw := strings.TrimSpace(os.Getenv("STA_SHUTDOWN_TIMEOUT")); raw != "" {
		parsed, err := time.ParseDuration(raw)
		if err != nil || parsed <= 0 {
			return Config{}, fmt.Errorf("STA_SHUTDOWN_TIMEOUT must be a positive duration")
		}
		config.ShutdownTimeout = parsed
	}
	if raw := strings.TrimSpace(os.Getenv("STA_SESSION_TTL")); raw != "" {
		parsed, err := time.ParseDuration(raw)
		if err != nil || parsed <= 0 {
			return Config{}, fmt.Errorf("STA_SESSION_TTL must be a positive duration")
		}
		config.SessionTTL = parsed
	}
	if raw := strings.TrimSpace(os.Getenv("STA_TELEGRAM_ACCOUNT_APPLICATION_CHAT_ID")); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil {
			return Config{}, fmt.Errorf("STA_TELEGRAM_ACCOUNT_APPLICATION_CHAT_ID must be a valid integer")
		}
		config.TelegramAccountApplicationChatID = parsed
	}
	if raw := strings.TrimSpace(os.Getenv("STA_SMTP_PORT")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > 65535 {
			return Config{}, fmt.Errorf("STA_SMTP_PORT must be a valid TCP port")
		}
		config.SMTPPort = parsed
	}
	if config.Environment != developmentEnvironment && config.Environment != productionEnvironment && config.Environment != "test" {
		return Config{}, fmt.Errorf("STA_ENV must be development, test, or production")
	}
	// A cleartext SMTP relay (MailHog) is only allowed outside production.
	config.SMTPAllowInsecure = config.Environment != productionEnvironment &&
		strings.EqualFold(strings.TrimSpace(os.Getenv("STA_SMTP_ALLOW_INSECURE")), "true")
	if raw, exists := os.LookupEnv("STA_REQUIRE_ADMIN_MFA"); exists {
		parsed, err := strconv.ParseBool(strings.TrimSpace(raw))
		if err != nil {
			return Config{}, fmt.Errorf("STA_REQUIRE_ADMIN_MFA must be true or false")
		}
		config.RequireAdminMFA = parsed
	} else if config.Environment == productionEnvironment {
		config.RequireAdminMFA = true
	}
	config.AdminMFAGrantTTL = 15 * time.Minute
	if raw := strings.TrimSpace(os.Getenv("STA_ADMIN_MFA_GRANT_TTL")); raw != "" {
		parsed, err := time.ParseDuration(raw)
		if err != nil || parsed < 0 {
			return Config{}, fmt.Errorf("STA_ADMIN_MFA_GRANT_TTL must be a non-negative duration (0 disables)")
		}
		config.AdminMFAGrantTTL = parsed
	}
	if raw, exists := os.LookupEnv("STA_REQUIRE_FILE_SCAN"); exists {
		parsed, err := strconv.ParseBool(strings.TrimSpace(raw))
		if err != nil {
			return Config{}, fmt.Errorf("STA_REQUIRE_FILE_SCAN must be true or false")
		}
		config.RequireFileScan = parsed
	} else if config.Environment == productionEnvironment {
		config.RequireFileScan = true
	}
	if raw, exists := os.LookupEnv("STA_TELEGRAM_CROSS_CHECK_ALLOW_TEST_PROVISIONING"); exists {
		parsed, err := strconv.ParseBool(strings.TrimSpace(raw))
		if err != nil {
			return Config{}, fmt.Errorf("STA_TELEGRAM_CROSS_CHECK_ALLOW_TEST_PROVISIONING must be true or false")
		}
		config.TelegramCrossCheckAllowTestProvisioning = parsed
	}
	if config.HTTPAddr == "" {
		return Config{}, fmt.Errorf("STA_HTTP_ADDR must not be empty")
	}
	if err := validateOrigins(config.Environment, config.AllowedOrigins); err != nil {
		return Config{}, err
	}
	if config.Environment == productionEnvironment {
		if config.DatabaseURL == "" {
			return Config{}, fmt.Errorf("STA_DATABASE_URL is required in production")
		}
		if len(config.EmailEncryptionKey) != 32 || len(config.LookupHMACKey) != 32 {
			return Config{}, fmt.Errorf("field encryption and lookup keys are required in production")
		}
		if config.RedisURL == "" {
			return Config{}, fmt.Errorf("STA_REDIS_URL is required in production")
		}
		if config.TelegramCrossCheckAllowTestProvisioning {
			return Config{}, fmt.Errorf("Telegram cross-check test provisioning must be disabled in production")
		}
		if config.TelegramCrossCheckToken != "" && len([]rune(config.TelegramCrossCheckToken)) < 32 {
			return Config{}, fmt.Errorf("STA_TELEGRAM_CROSS_CHECK_TOKEN must contain at least 32 characters in production")
		}
		if config.BrochureDiscoveryAgentToken != "" && len(config.BrochureDiscoveryAgentToken) < 32 {
			return Config{}, fmt.Errorf("STA_BROCHURE_DISCOVERY_AGENT_TOKEN must contain at least 32 characters in production")
		}
		if config.ExtractionServiceToken != "" && len(config.ExtractionServiceToken) < 32 {
			return Config{}, fmt.Errorf("STA_EXTRACTION_SERVICE_TOKEN must contain at least 32 characters in production")
		}
	}
	config.EnableDebugResponses = config.Environment == developmentEnvironment
	config.CookieSecure = config.Environment == productionEnvironment
	if config.CookieSecure {
		if u, err := url.Parse(config.PublicBaseURL); err == nil && u.Hostname() != "" {
			config.CookieDomain = u.Hostname()
		}
	}

	return config, nil
}

func decodeKey(key string) ([]byte, error) {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return nil, nil
	}
	decoded, err := base64.RawStdEncoding.DecodeString(raw)
	if err != nil {
		decoded, err = base64.StdEncoding.DecodeString(raw)
	}
	if err != nil || len(decoded) != 32 {
		return nil, fmt.Errorf("%s must be a base64-encoded 32-byte key", key)
	}
	return decoded, nil
}

// decodeKeyList parses a comma-separated list of base64-encoded 32-byte keys.
// An empty or unset value yields a nil slice.
func decodeKeyList(key string) ([][]byte, error) {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return nil, nil
	}
	var keys [][]byte
	for _, entry := range strings.Split(raw, ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		decoded, err := base64.RawStdEncoding.DecodeString(entry)
		if err != nil {
			decoded, err = base64.StdEncoding.DecodeString(entry)
		}
		if err != nil || len(decoded) != 32 {
			return nil, fmt.Errorf("%s entries must each be a base64-encoded 32-byte key", key)
		}
		keys = append(keys, decoded)
	}
	return keys, nil
}

// decodeKeyRing parses STA_FIELD_ENCRYPTION_KEYS ("1:<b64>,2:<b64>") plus
// STA_FIELD_ENCRYPTION_PRIMARY_VERSION. Both empty means "no keyring" (the
// single-key path stays in effect); a partial config is a hard error.
func decodeKeyRing() (map[byte][]byte, byte, error) {
	raw := strings.TrimSpace(os.Getenv("STA_FIELD_ENCRYPTION_KEYS"))
	primaryRaw := strings.TrimSpace(os.Getenv("STA_FIELD_ENCRYPTION_PRIMARY_VERSION"))
	if raw == "" && primaryRaw == "" {
		return nil, 0, nil
	}
	if raw == "" || primaryRaw == "" {
		return nil, 0, fmt.Errorf("STA_FIELD_ENCRYPTION_KEYS and STA_FIELD_ENCRYPTION_PRIMARY_VERSION must be set together")
	}
	primary, err := strconv.Atoi(primaryRaw)
	if err != nil || primary < 1 || primary > 255 {
		return nil, 0, fmt.Errorf("STA_FIELD_ENCRYPTION_PRIMARY_VERSION must be an integer 1-255")
	}
	keys := make(map[byte][]byte)
	for _, pair := range strings.Split(raw, ",") {
		pair = strings.TrimSpace(pair)
		if pair == "" {
			continue
		}
		version, encoded, ok := strings.Cut(pair, ":")
		if !ok {
			return nil, 0, fmt.Errorf("STA_FIELD_ENCRYPTION_KEYS entries must be \"<version>:<base64 key>\"")
		}
		v, err := strconv.Atoi(strings.TrimSpace(version))
		if err != nil || v < 1 || v > 255 {
			return nil, 0, fmt.Errorf("STA_FIELD_ENCRYPTION_KEYS version %q must be an integer 1-255", version)
		}
		decoded, err := base64.RawStdEncoding.DecodeString(strings.TrimSpace(encoded))
		if err != nil {
			decoded, err = base64.StdEncoding.DecodeString(strings.TrimSpace(encoded))
		}
		if err != nil || len(decoded) != 32 {
			return nil, 0, fmt.Errorf("STA_FIELD_ENCRYPTION_KEYS version %d must be a base64-encoded 32-byte key", v)
		}
		keys[byte(v)] = decoded
	}
	if len(keys[byte(primary)]) != 32 {
		return nil, 0, fmt.Errorf("STA_FIELD_ENCRYPTION_PRIMARY_VERSION %d has no matching key in STA_FIELD_ENCRYPTION_KEYS", primary)
	}
	return keys, byte(primary), nil
}

func oauthProviderFromEnv(clientIDKey, clientSecretKey, redirectURLKey string) OAuthProviderConfig {
	return OAuthProviderConfig{
		ClientID:     strings.TrimSpace(os.Getenv(clientIDKey)),
		ClientSecret: strings.TrimSpace(os.Getenv(clientSecretKey)),
		RedirectURL:  strings.TrimSpace(os.Getenv(redirectURLKey)),
	}
}

func valueOrDefault(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func firstNonEmptyEnv(keys ...string) string {
	for _, key := range keys {
		if value := strings.TrimSpace(os.Getenv(key)); value != "" {
			return value
		}
	}
	return ""
}

func splitCSV(value string) []string {
	parts := strings.Split(value, ",")
	result := make([]string, 0, len(parts))
	seen := make(map[string]struct{}, len(parts))
	for _, part := range parts {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if _, exists := seen[part]; exists {
			continue
		}
		seen[part] = struct{}{}
		result = append(result, part)
	}
	return result
}

func validateOrigins(environment string, origins []string) error {
	if len(origins) == 0 {
		return fmt.Errorf("STA_ALLOWED_ORIGINS must contain at least one exact origin")
	}
	for _, origin := range origins {
		if origin == "*" {
			return fmt.Errorf("STA_ALLOWED_ORIGINS must not use wildcard origins")
		}
		parsed, err := url.Parse(origin)
		if err != nil || parsed.Host == "" || parsed.User != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			return fmt.Errorf("STA_ALLOWED_ORIGINS contains an invalid origin: %q", origin)
		}
		if parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" {
			return fmt.Errorf("STA_ALLOWED_ORIGINS must contain only scheme and authority: %q", origin)
		}
		if environment == productionEnvironment && parsed.Scheme == "http" && parsed.Hostname() != "localhost" {
			return fmt.Errorf("production origins must use HTTPS: %q", origin)
		}
	}
	return nil
}

// staDiscordGuildID is the community guild whose bot also serves Discord
// OAuth role checks when no dedicated OAuth bot token is configured.
const staDiscordGuildID = "1349295394768556053"

// DiscordOAuthBot returns the bot token used for Discord role checks after
// OAuth and for direct-message notifications: STA_DISCORD_OAUTH_BOT_TOKEN, or
// the mail bot when that bot belongs to the STA guild.
func (c Config) DiscordOAuthBot() string {
	if c.DiscordOAuthBotToken != "" {
		return c.DiscordOAuthBotToken
	}
	if c.DiscordMailGuildID == staDiscordGuildID {
		return c.DiscordMailBotToken
	}
	return ""
}
