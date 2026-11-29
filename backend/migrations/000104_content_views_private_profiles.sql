-- Deduplicated view counts for experience articles and portfolios, and a
-- 'private' public-profile visibility.

CREATE TABLE content_views (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    target_type VARCHAR(16) NOT NULL CHECK (target_type IN ('experience', 'portfolio')),
    target_id UUID NOT NULL,
    viewer_account_id UUID REFERENCES accounts(id) ON DELETE CASCADE,
    -- HMAC of the client IP under the lookup key; the raw IP is never stored.
    viewer_ip_hash BYTEA,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT content_views_viewer_present
        CHECK (viewer_account_id IS NOT NULL OR viewer_ip_hash IS NOT NULL),
    CONSTRAINT content_views_ip_hash_not_empty
        CHECK (viewer_ip_hash IS NULL OR octet_length(viewer_ip_hash) > 0)
);

CREATE UNIQUE INDEX content_views_account_unique
    ON content_views (target_type, target_id, viewer_account_id)
    WHERE viewer_account_id IS NOT NULL;

CREATE UNIQUE INDEX content_views_anonymous_ip_unique
    ON content_views (target_type, target_id, viewer_ip_hash)
    WHERE viewer_account_id IS NULL;

CREATE INDEX content_views_ip_idx
    ON content_views (target_type, target_id, viewer_ip_hash)
    WHERE viewer_ip_hash IS NOT NULL;

CREATE INDEX content_views_viewer_account_idx
    ON content_views (viewer_account_id)
    WHERE viewer_account_id IS NOT NULL;

ALTER TABLE account_profiles
    DROP CONSTRAINT account_profiles_profile_visibility_check,
    ADD CONSTRAINT account_profiles_profile_visibility_check
        CHECK (profile_visibility IN ('public', 'members', 'private'));

COMMENT ON TABLE content_views IS
    'One row per counted viewer of an experience or portfolio; signed-in viewers by account, anonymous viewers by IP HMAC. An anonymous row is claimed by the first account seen from the same IP.';
COMMENT ON COLUMN account_profiles.profile_visibility IS
    'public, members (signed-in only), or private (owner only; cannot be mentioned).';
