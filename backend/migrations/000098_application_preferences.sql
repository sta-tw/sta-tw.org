-- User-ordered preference ranking across confirmed applications, used by the
-- cross-check result view. NULL means the application is not ranked.

ALTER TABLE applications
    ADD COLUMN preference_rank SMALLINT,
    ADD CONSTRAINT applications_preference_rank_range CHECK (
        preference_rank IS NULL OR preference_rank BETWEEN 1 AND 200
    );

CREATE UNIQUE INDEX applications_account_preference_rank_unique
    ON applications (account_id, preference_rank)
    WHERE preference_rank IS NOT NULL;
