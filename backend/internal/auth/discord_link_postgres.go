package auth

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// currentAcademicYearSettingKey is the site-wide "current academic year"
// shared with the admissions catalog switch.
const currentAcademicYearSettingKey = "admissions_display_latest_year"

// UpsertDiscordLink stores the encrypted Discord user ID for DM delivery. A
// stale link holding the same Discord ID on another account is dropped first.
func (s *PostgresStore) UpsertDiscordLink(ctx context.Context, accountID uuid.UUID, userIDCiphertext, userIDHash []byte) error {
	if len(userIDCiphertext) == 0 || len(userIDHash) == 0 {
		return ErrInvalidInput
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin Discord link: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `DELETE FROM account_discord_links WHERE discord_user_id_hash = $1 AND account_id <> $2`, userIDHash, accountID); err != nil {
		return fmt.Errorf("release stale Discord link: %w", err)
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO account_discord_links (account_id, discord_user_id_ciphertext, discord_user_id_hash)
		VALUES ($1, $2, $3)
		ON CONFLICT (account_id) DO UPDATE SET
			discord_user_id_ciphertext = EXCLUDED.discord_user_id_ciphertext,
			discord_user_id_hash = EXCLUDED.discord_user_id_hash
	`, accountID, userIDCiphertext, userIDHash); err != nil {
		return mapStoreError(err)
	}
	return tx.Commit(ctx)
}

func (s *PostgresStore) ApplyDiscordRoleVerification(ctx context.Context, accountID uuid.UUID, check discordRoleVerificationCheck) error {
	if (check.Source != "oauth_bind" && check.Source != "oauth_login") || (check.LookupStatus != "matched" && check.LookupStatus != "no_role" && check.LookupStatus != "lookup_failed") {
		return errors.New("invalid Discord role verification check")
	}
	if check.LookupStatus == "matched" && len(check.Roles) == 0 {
		return errors.New("matched Discord role verification has no roles")
	}
	if check.LookupStatus == "no_role" && (len(check.Roles) != 0 || check.ErrorCode != "") {
		return errors.New("invalid empty Discord role verification")
	}
	if check.LookupStatus == "lookup_failed" && (check.ErrorCode == "" || len(check.ErrorCode) > 64 || len(check.Roles) != 0) {
		return errors.New("invalid Discord role lookup error")
	}
	for _, role := range check.Roles {
		year, ok := discordAcademicYearFromRoleName(role.RoleName)
		if role.RoleID == "" || !ok || year != role.AcademicYear {
			return errors.New("invalid Discord academic role")
		}
	}
	if check.CheckedAt.IsZero() {
		check.CheckedAt = time.Now().UTC()
	} else {
		check.CheckedAt = check.CheckedAt.UTC()
	}
	roles := check.Roles
	if roles == nil {
		roles = []discordAcademicRole{}
	}
	rolesJSON, err := json.Marshal(roles)
	if err != nil {
		return fmt.Errorf("encode Discord academic roles: %w", err)
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin Discord role verification: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var currentYear int
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(
			(SELECT CASE WHEN value ~ '^[0-9]{1,3}$' THEN value::integer END
			 FROM app_settings WHERE key = $1),
			(SELECT MAX(academic_year)::integer
			 FROM academic_programs
			 WHERE review_status = 'published' AND admission_quota > 0),
			0
		)
	`, currentAcademicYearSettingKey).Scan(&currentYear); err != nil {
		return fmt.Errorf("read current academic year for Discord verification: %w", err)
	}

	var previousIdentityStatus, accountStatus string
	var previousIdentityVerified bool
	var previousIdentityType sql.NullString
	err = tx.QueryRow(ctx, `
		SELECT identity_status, school_identity_verified, identity_type, account_status
		FROM accounts
		WHERE id = $1
		FOR UPDATE
	`, accountID).Scan(&previousIdentityStatus, &previousIdentityVerified, &previousIdentityType, &accountStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("lock account for Discord role verification: %w", err)
	}

	lookupStatus := check.LookupStatus
	var targetIdentityType any
	var skipReason string
	identitySynced := false
	resultIdentityStatus := previousIdentityStatus
	var resultIdentityType any
	if previousIdentityType.Valid {
		resultIdentityType = previousIdentityType.String
	}
	resultSchoolIdentityVerified := previousIdentityVerified
	if lookupStatus == "matched" {
		if currentYear < 100 || currentYear > 999 {
			lookupStatus = "year_unavailable"
			skipReason = "year_unavailable"
		} else {
			target := discordRoleTarget(check.Roles, currentYear)
			targetIdentityType = target
			switch {
			case accountStatus != "active":
				skipReason = "account_inactive"
			case previousIdentityStatus == "parent" || previousIdentityStatus == "educator" ||
				(previousIdentityType.Valid && previousIdentityType.String != "student" && previousIdentityType.String != "senior"):
				skipReason = "identity_type_preserved"
			case previousIdentityStatus == target && previousIdentityVerified && previousIdentityType.Valid && previousIdentityType.String == target:
				skipReason = "already_current"
			default:
				if _, err := tx.Exec(ctx, `
					UPDATE accounts
					SET identity_status = $2,
						school_identity_verified = true,
						identity_type = $2,
						updated_at = CURRENT_TIMESTAMP
					WHERE id = $1
				`, accountID, target); err != nil {
					return fmt.Errorf("apply Discord role identity to account: %w", err)
				}
				identitySynced = true
				resultIdentityStatus = target
				resultIdentityType = target
				resultSchoolIdentityVerified = true
			}
		}
	}

	var currentYearValue any
	if lookupStatus != "year_unavailable" && currentYear >= 100 && currentYear <= 999 {
		currentYearValue = currentYear
	}
	var previousIdentityTypeValue any
	if previousIdentityType.Valid {
		previousIdentityTypeValue = previousIdentityType.String
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO discord_role_verification_checks (
			account_id, source, guild_id, lookup_status, detected_roles,
			current_academic_year, target_identity_type, previous_identity_status,
			previous_identity_type, previous_school_identity_verified,
			result_identity_status, result_identity_type, result_school_identity_verified,
			identity_synced, skip_reason, error_code, checked_at
		)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
	`, accountID, check.Source, discordGuild, lookupStatus, string(rolesJSON), currentYearValue,
		targetIdentityType, previousIdentityStatus, previousIdentityTypeValue, previousIdentityVerified,
		resultIdentityStatus, resultIdentityType, resultSchoolIdentityVerified,
		identitySynced, nullableString(skipReason), nullableString(check.ErrorCode), check.CheckedAt); err != nil {
		return fmt.Errorf("save Discord role verification result: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit Discord role verification: %w", err)
	}
	return nil
}

func nullableString(value string) any {
	if value == "" {
		return nil
	}
	return value
}
