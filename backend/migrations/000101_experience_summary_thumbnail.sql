-- Article summary and thumbnail choice. Thumbnail images are uploaded first
-- (tracked in experience_thumbnails, owned by the uploader) and attached to a
-- revision by storage key. The image is only served while it is attached to
-- a published, approved revision, or to its owner and administrators.

CREATE TABLE experience_thumbnails (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL UNIQUE
        CHECK (char_length(storage_key) BETWEEN 1 AND 512),
    mime_type TEXT NOT NULL
        CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp')),
    file_size_bytes BIGINT NOT NULL
        CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
    sha256_hex TEXT NOT NULL
        CHECK (sha256_hex ~ '^[0-9a-f]{64}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX experience_thumbnails_account_idx
    ON experience_thumbnails (account_id, created_at DESC);

ALTER TABLE experience_revisions
    ADD COLUMN summary TEXT NOT NULL DEFAULT ''
        CONSTRAINT experience_revisions_summary_length CHECK (char_length(summary) <= 500),
    ADD COLUMN thumbnail_source TEXT NOT NULL DEFAULT 'body'
        CONSTRAINT experience_revisions_thumbnail_source_check
        CHECK (thumbnail_source IN ('body', 'upload', 'none')),
    ADD COLUMN thumbnail_key TEXT
        CONSTRAINT experience_revisions_thumbnail_key_fk
        REFERENCES experience_thumbnails(storage_key) ON DELETE RESTRICT,
    ADD CONSTRAINT experience_revisions_thumbnail_key_check
        CHECK ((thumbnail_source = 'upload') = (thumbnail_key IS NOT NULL));

CREATE INDEX experience_revisions_thumbnail_key_idx
    ON experience_revisions (thumbnail_key)
    WHERE thumbnail_key IS NOT NULL;
