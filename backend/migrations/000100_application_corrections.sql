-- User-submitted candidate number corrections. Candidate numbers are locked
-- after the first submission; a change is requested here and applied only
-- after administrator review.

CREATE TABLE application_corrections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    candidate_number_ciphertext BYTEA NOT NULL,
    candidate_number_lookup_hash BYTEA NOT NULL,
    candidate_number_last4 TEXT NOT NULL
        CHECK (candidate_number_last4 ~ '^[[:alnum:]]{4}$'),
    candidate_name_ciphertext BYTEA,
    reason TEXT NOT NULL
        CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'approved', 'rejected')),
    review_reason TEXT
        CHECK (review_reason IS NULL OR char_length(review_reason) <= 2000),
    reviewed_by UUID REFERENCES accounts(id) ON DELETE RESTRICT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT application_corrections_review_state CHECK (
        (status = 'pending' AND reviewed_at IS NULL)
        OR (status <> 'pending' AND reviewed_at IS NOT NULL)
    )
);

CREATE UNIQUE INDEX application_corrections_one_pending
    ON application_corrections (application_id)
    WHERE status = 'pending';

CREATE INDEX application_corrections_status_created
    ON application_corrections (status, created_at);

CREATE INDEX application_corrections_account
    ON application_corrections (account_id);

COMMENT ON TABLE application_corrections IS
    '准考證號碼更正申請；完整號碼與姓名只保存加密值，不得寫入稽核紀錄。';
