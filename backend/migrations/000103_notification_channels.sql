-- Notification channels: a Discord direct-message switch next to email, an
-- optional encrypted link on in-app notifications, the Discord DM outbox, and
-- the run record that keeps the notification-worker daily schedule to one run
-- per Asia/Taipei day across replicas.

ALTER TABLE notification_preferences
    ADD COLUMN discord_enabled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE notifications
    ADD COLUMN link_ciphertext BYTEA,
    ADD CONSTRAINT notifications_link_not_empty
        CHECK (link_ciphertext IS NULL OR octet_length(link_ciphertext) > 0);

CREATE TABLE discord_dm_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    kind VARCHAR(64) NOT NULL,
    dedup_key VARCHAR(200) NOT NULL,
    payload_ciphertext BYTEA NOT NULL,
    -- failed is terminal for permanent Discord refusals (403: DMs closed or no
    -- shared guild); abandoned is terminal after max_attempts retries.
    status VARCHAR(16) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'abandoned')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 100),
    last_error TEXT,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT discord_dm_outbox_kind_not_blank CHECK (length(btrim(kind)) > 0),
    CONSTRAINT discord_dm_outbox_dedup_key_not_blank CHECK (length(btrim(dedup_key)) > 0),
    CONSTRAINT discord_dm_outbox_payload_not_empty CHECK (octet_length(payload_ciphertext) > 0),
    UNIQUE (account_id, dedup_key)
);

CREATE INDEX discord_dm_outbox_due_idx
    ON discord_dm_outbox (status, next_attempt_at, created_at);

CREATE TRIGGER discord_dm_outbox_set_updated_at
BEFORE UPDATE ON discord_dm_outbox
FOR EACH ROW
EXECUTE FUNCTION set_updated_at();

CREATE TABLE notification_schedule_runs (
    job_name VARCHAR(64) NOT NULL CHECK (length(btrim(job_name)) > 0),
    run_date DATE NOT NULL,
    created_count INTEGER NOT NULL DEFAULT 0 CHECK (created_count >= 0),
    completed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (job_name, run_date)
);

-- The verification_open broadcast fires when an administrator advances the
-- shared current academic year beyond every year already announced. Seed the
-- announced and dispatched markers with today's value so deploying this
-- migration never announces the current year retroactively.
INSERT INTO app_settings (key, value)
SELECT 'verification_open_announced_year', value
FROM app_settings
WHERE key = 'admissions_display_latest_year'
ON CONFLICT (key) DO NOTHING;

INSERT INTO app_settings (key, value)
SELECT 'verification_open_dispatched_year', value
FROM app_settings
WHERE key = 'admissions_display_latest_year'
ON CONFLICT (key) DO NOTHING;

COMMENT ON TABLE discord_dm_outbox IS
    'Discord direct-message durable outbox; the payload is field-encrypted and the recipient is resolved from account_discord_links at send time.';
COMMENT ON TABLE notification_schedule_runs IS
    'One row per notification-worker scheduled job and Asia/Taipei date; guarded by an advisory lock so replicas run each job once a day.';
