-- Portfolio v2: one 備審 per 校系 holding several named PDFs, shared at one
-- visibility (private / exchange / public), with admin review, likes and
-- bookmarks. The v1 portfolio_projects / portfolio_files tables are untouched.

CREATE TABLE portfolios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    academic_year SMALLINT NOT NULL CHECK (academic_year BETWEEN 100 AND 999),
    school_name TEXT NOT NULL CHECK (char_length(school_name) BETWEEN 1 AND 100),
    program_name TEXT NOT NULL CHECK (char_length(program_name) BETWEEN 1 AND 100),
    visibility VARCHAR(16) NOT NULL CHECK (visibility IN ('private', 'exchange', 'public')),
    review_status VARCHAR(16) NOT NULL DEFAULT 'draft'
        CHECK (review_status IN ('draft', 'pending_review', 'approved', 'rejected')),
    rejection_reason TEXT,
    reviewed_by UUID REFERENCES accounts(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT portfolios_private_is_draft CHECK (visibility <> 'private' OR review_status = 'draft'),
    CONSTRAINT portfolios_rejection_reason_state CHECK (
        (review_status = 'rejected' AND rejection_reason IS NOT NULL AND char_length(rejection_reason) BETWEEN 1 AND 2000)
        OR (review_status <> 'rejected' AND rejection_reason IS NULL)
    )
);

CREATE INDEX portfolios_account_updated_idx ON portfolios (account_id, updated_at DESC);
CREATE INDEX portfolios_approved_browse_idx ON portfolios (visibility, updated_at DESC) WHERE review_status = 'approved';
CREATE INDEX portfolios_review_queue_idx ON portfolios (review_status, updated_at DESC);

CREATE TABLE portfolio_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    portfolio_id UUID NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    position SMALLINT NOT NULL CHECK (position BETWEEN 0 AND 9),
    name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 25),
    original_file_name TEXT NOT NULL CHECK (char_length(original_file_name) BETWEEN 1 AND 255),
    storage_key TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL CHECK (mime_type = 'application/pdf'),
    file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes BETWEEN 1 AND 20971520),
    sha256_hex CHAR(64) NOT NULL CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Deferred so a save can reorder items inside one transaction.
    CONSTRAINT portfolio_items_position_unique UNIQUE (portfolio_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE portfolio_likes (
    portfolio_id UUID NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (portfolio_id, account_id)
);

CREATE INDEX portfolio_likes_account_idx ON portfolio_likes (account_id);

CREATE TABLE saved_portfolios (
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    portfolio_id UUID NOT NULL REFERENCES portfolios(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, portfolio_id)
);

CREATE INDEX saved_portfolios_account_created_idx ON saved_portfolios (account_id, created_at DESC);

-- No FK on portfolio_id: the history outlives a deleted portfolio.
CREATE TABLE portfolio_review_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    portfolio_id UUID NOT NULL,
    actor_account_id UUID,
    action VARCHAR(32) NOT NULL CHECK (length(btrim(action)) > 0),
    from_status VARCHAR(16),
    to_status VARCHAR(16),
    reason TEXT CHECK (reason IS NULL OR char_length(reason) <= 2000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX portfolio_review_events_portfolio_idx ON portfolio_review_events (portfolio_id, created_at DESC);

CREATE OR REPLACE FUNCTION prevent_portfolio_review_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'portfolio_review_events is append-only';
END;
$$;

CREATE TRIGGER portfolio_review_events_no_mutation
BEFORE UPDATE OR DELETE ON portfolio_review_events
FOR EACH ROW
EXECUTE FUNCTION prevent_portfolio_review_event_mutation();

COMMENT ON TABLE portfolios IS '備審 v2：每校系一份、多個具名 PDF，私人／交換／公開與審核狀態。';
COMMENT ON TABLE portfolio_items IS '備審 v2 的具名 PDF；物件私有儲存，經短效簽章網址下載。';
COMMENT ON TABLE portfolio_review_events IS '備審 v2 送審、審核與編輯重設紀錄；append-only。';
