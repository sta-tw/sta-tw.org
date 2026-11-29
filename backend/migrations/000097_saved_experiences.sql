-- Account-scoped bookmarks for public experience articles.

CREATE TABLE saved_experiences (
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    experience_id UUID NOT NULL REFERENCES experiences(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (account_id, experience_id)
);

CREATE INDEX saved_experiences_account_created_idx
    ON saved_experiences (account_id, created_at DESC);

CREATE INDEX saved_experiences_experience_idx
    ON saved_experiences (experience_id);
