-- Discord account links (encrypted raw user ID for direct-message
-- notifications) and the append-only log of Discord academic-role checks that
-- run after a Discord OAuth bind or login.

CREATE TABLE account_discord_links (
    account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    discord_user_id_ciphertext BYTEA NOT NULL,
    discord_user_id_hash BYTEA NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT account_discord_links_ciphertext_not_empty CHECK (octet_length(discord_user_id_ciphertext) > 0),
    CONSTRAINT account_discord_links_hash_not_empty CHECK (octet_length(discord_user_id_hash) > 0)
);

CREATE TRIGGER account_discord_links_set_updated_at
BEFORE UPDATE ON account_discord_links
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

-- Removing a Discord OAuth identity (unbind, account purge or erase) always
-- drops the stored Discord user ID with it.
CREATE OR REPLACE FUNCTION delete_account_discord_link_on_unbind()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.provider = 'discord' THEN
        DELETE FROM account_discord_links WHERE account_id = OLD.account_id;
    END IF;
    RETURN OLD;
END;
$$;

CREATE TRIGGER oauth_identities_discord_unbind
AFTER DELETE ON oauth_identities
FOR EACH ROW
EXECUTE FUNCTION delete_account_discord_link_on_unbind();

CREATE TABLE discord_role_verification_checks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    source VARCHAR(16) NOT NULL CHECK (source IN ('oauth_bind', 'oauth_login')),
    guild_id VARCHAR(32) NOT NULL CHECK (guild_id ~ '^[0-9]{17,20}$'),
    lookup_status VARCHAR(24) NOT NULL CHECK (
        lookup_status IN ('matched', 'no_role', 'lookup_failed', 'year_unavailable')
    ),
    detected_roles JSONB NOT NULL DEFAULT '[]'::jsonb
        CHECK (jsonb_typeof(detected_roles) = 'array'),
    current_academic_year SMALLINT CHECK (current_academic_year BETWEEN 100 AND 999),
    target_identity_type VARCHAR(16)
        CHECK (target_identity_type IS NULL OR target_identity_type IN ('student', 'senior')),
    previous_identity_status VARCHAR(16) NOT NULL
        CHECK (previous_identity_status IN ('temporary', 'student', 'senior', 'parent', 'educator')),
    previous_identity_type VARCHAR(16)
        CHECK (previous_identity_type IS NULL OR previous_identity_type IN ('student', 'senior', 'parent', 'educator')),
    previous_school_identity_verified BOOLEAN NOT NULL,
    result_identity_status VARCHAR(16) NOT NULL
        CHECK (result_identity_status IN ('temporary', 'student', 'senior', 'parent', 'educator')),
    result_identity_type VARCHAR(16)
        CHECK (result_identity_type IS NULL OR result_identity_type IN ('student', 'senior', 'parent', 'educator')),
    result_school_identity_verified BOOLEAN NOT NULL,
    identity_synced BOOLEAN NOT NULL DEFAULT FALSE,
    skip_reason VARCHAR(48)
        CHECK (skip_reason IS NULL OR skip_reason IN (
            'already_current', 'account_inactive', 'identity_type_preserved', 'year_unavailable'
        )),
    error_code VARCHAR(64),
    checked_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT discord_role_verification_status_shape CHECK (
        (lookup_status = 'matched'
            AND jsonb_array_length(detected_roles) > 0
            AND target_identity_type IS NOT NULL
            AND current_academic_year BETWEEN 100 AND 999)
        OR (lookup_status = 'no_role'
            AND jsonb_array_length(detected_roles) = 0
            AND target_identity_type IS NULL
            AND error_code IS NULL)
        OR (lookup_status = 'lookup_failed'
            AND jsonb_array_length(detected_roles) = 0
            AND target_identity_type IS NULL
            AND error_code IS NOT NULL)
        OR (lookup_status = 'year_unavailable'
            AND jsonb_array_length(detected_roles) > 0
            AND target_identity_type IS NULL
            AND current_academic_year IS NULL
            AND error_code IS NULL)
    ),
    CONSTRAINT discord_role_verification_synced_shape CHECK (
        NOT identity_synced
        OR (lookup_status = 'matched'
            AND result_identity_status = target_identity_type
            AND result_identity_type = target_identity_type
            AND result_school_identity_verified)
    ),
    CONSTRAINT discord_role_verification_error_shape CHECK (
        (lookup_status = 'lookup_failed') = (error_code IS NOT NULL)
    )
);

CREATE INDEX discord_role_verification_checks_account_idx
    ON discord_role_verification_checks (account_id, checked_at DESC);

CREATE OR REPLACE FUNCTION prevent_discord_role_verification_check_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'discord_role_verification_checks is append-only';
END;
$$;

CREATE TRIGGER discord_role_verification_checks_no_mutation
BEFORE UPDATE OR DELETE ON discord_role_verification_checks
FOR EACH ROW
EXECUTE FUNCTION prevent_discord_role_verification_check_mutation();

COMMENT ON TABLE account_discord_links IS
    'Encrypted raw Discord user ID per account, used only for direct-message notifications; deleted on unbind.';
COMMENT ON TABLE discord_role_verification_checks IS
    'Discord academic-role lookup results and the identity state before and after each OAuth bind or login; append-only.';
COMMENT ON COLUMN discord_role_verification_checks.detected_roles IS
    'Matched annual Discord role IDs, names, and academic years; contains no OAuth token or Discord subject.';
