package content

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"sta-backend/internal/pagination"
)

type PostgresRepository struct{ pool *pgxpool.Pool }

func NewPostgresRepository(pool *pgxpool.Pool) (*PostgresRepository, error) {
	if pool == nil {
		return nil, errors.New("postgres pool is nil")
	}
	return &PostgresRepository{pool: pool}, nil
}

func (r *PostgresRepository) ListSpaces(ctx context.Context, accountID *uuid.UUID) ([]Space, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT f.id::text, f.space_type, f.display_name, f.academic_year,
		       COALESCE(f.school_code, ''), COALESCE(f.program_code, ''),
		       EXISTS (SELECT 1 FROM forum_memberships m WHERE m.space_id = f.id AND m.account_id = $1 AND m.status = 'active')
		FROM forum_spaces f
		WHERE f.is_active = TRUE
		  AND (
			f.space_type = 'global'
			OR ($1::uuid IS NOT NULL AND f.space_type = 'annual' AND EXISTS (
				SELECT 1 FROM applications a JOIN accounts ac ON ac.id = a.account_id
				WHERE a.account_id = $1 AND ac.identity_status = 'student' AND a.academic_year = f.academic_year AND a.status = 'confirmed'
			))
			OR ($1::uuid IS NOT NULL AND f.space_type = 'school_program' AND EXISTS (
				SELECT 1 FROM applications a WHERE a.account_id = $1 AND a.academic_year = f.academic_year
				  AND a.school_code = f.school_code AND a.program_code = f.program_code AND a.status = 'confirmed'
			))
		  )
		ORDER BY f.space_type, f.academic_year DESC NULLS LAST, f.school_code, f.program_code
	`, accountID)
	if err != nil {
		return nil, fmt.Errorf("list forum spaces: %w", err)
	}
	defer rows.Close()
	result := make([]Space, 0)
	for rows.Next() {
		var space Space
		var idText string
		if err := rows.Scan(&idText, &space.SpaceType, &space.DisplayName, &space.AcademicYear, &space.SchoolCode, &space.ProgramCode, &space.Joined); err != nil {
			return nil, fmt.Errorf("scan forum space: %w", err)
		}
		space.ID, err = uuid.Parse(idText)
		if err != nil {
			return nil, fmt.Errorf("parse forum space id: %w", err)
		}
		result = append(result, space)
	}
	return result, rows.Err()
}

func (r *PostgresRepository) JoinSpace(ctx context.Context, accountID, spaceID uuid.UUID) error {
	command, err := r.pool.Exec(ctx, `
		INSERT INTO forum_memberships (account_id, space_id, status, joined_at, removed_at)
		SELECT $1, f.id, 'active', CURRENT_TIMESTAMP, NULL
		FROM forum_spaces f
		WHERE f.id = $2 AND f.is_active = TRUE
		  AND (
			f.space_type = 'global'
			OR (f.space_type = 'annual' AND EXISTS (SELECT 1 FROM applications a JOIN accounts ac ON ac.id = a.account_id WHERE a.account_id = $1 AND ac.identity_status = 'student' AND a.academic_year = f.academic_year AND a.status = 'confirmed'))
			OR (f.space_type = 'school_program' AND EXISTS (SELECT 1 FROM applications a WHERE a.account_id = $1 AND a.academic_year = f.academic_year AND a.school_code = f.school_code AND a.program_code = f.program_code AND a.status = 'confirmed'))
		  )
		ON CONFLICT (account_id, space_id) DO UPDATE SET status = 'active', removed_at = NULL
	`, accountID, spaceID)
	if err != nil {
		return mapContentError(err)
	}
	if command.RowsAffected() != 1 {
		return ErrForbidden
	}
	return nil
}

func (r *PostgresRepository) LeaveSpace(ctx context.Context, accountID, spaceID uuid.UUID) error {
	command, err := r.pool.Exec(ctx, `UPDATE forum_memberships SET status = 'removed', removed_at = CURRENT_TIMESTAMP WHERE account_id = $1 AND space_id = $2`, accountID, spaceID)
	if err != nil {
		return fmt.Errorf("leave forum space: %w", err)
	}
	if command.RowsAffected() != 1 {
		return ErrNotFound
	}
	return nil
}

func (r *PostgresRepository) ListThreads(ctx context.Context, accountID *uuid.UUID, spaceID uuid.UUID, limit int, after pagination.Cursor) ([]Thread, string, error) {
	limit = pagination.ClampLimit(limit, 50, 100)
	var afterTime *time.Time
	var afterID *uuid.UUID
	if !after.Zero() {
		t := after.Time
		id := after.UUID()
		afterTime, afterID = &t, &id
	}
	rows, err := r.pool.Query(ctx, `
		SELECT t.id::text, t.space_id, t.title, t.created_at, t.updated_at, t.status = 'locked'
		FROM forum_threads t
		JOIN forum_spaces f ON f.id = t.space_id AND f.is_active = TRUE
		WHERE t.space_id = $1 AND t.status IN ('published', 'locked')
		  AND ($3::timestamptz IS NULL OR (t.updated_at, t.id) < ($3::timestamptz, $4::uuid))
		  AND (
			f.space_type = 'global'
			OR ($2::uuid IS NOT NULL AND f.space_type = 'annual' AND EXISTS (
				SELECT 1 FROM applications a JOIN accounts ac ON ac.id = a.account_id
				WHERE a.account_id = $2 AND ac.identity_status = 'student' AND a.academic_year = f.academic_year AND a.status = 'confirmed'
			))
			OR ($2::uuid IS NOT NULL AND f.space_type = 'school_program' AND EXISTS (
				SELECT 1 FROM applications a
				WHERE a.account_id = $2 AND a.academic_year = f.academic_year AND a.school_code = f.school_code
				  AND a.program_code = f.program_code AND a.status = 'confirmed'
			))
		  )
		ORDER BY t.updated_at DESC, t.id DESC
		LIMIT $5
	`, spaceID, accountID, afterTime, afterID, limit)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	result := make([]Thread, 0)
	for rows.Next() {
		var thread Thread
		var idText string
		if err := rows.Scan(&idText, &thread.SpaceID, &thread.Title, &thread.CreatedAt, &thread.UpdatedAt, &thread.Locked); err != nil {
			return nil, "", err
		}
		thread.ID, err = uuid.Parse(idText)
		if err != nil {
			return nil, "", err
		}
		result = append(result, thread)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	var next string
	if n := len(result); n > 0 {
		last := result[n-1]
		next = pagination.Next(n, limit, last.UpdatedAt, last.ID)
	}
	return result, next, nil
}

func (r *PostgresRepository) ListPosts(ctx context.Context, accountID *uuid.UUID, threadID uuid.UUID, limit int, after pagination.Cursor) ([]Post, string, error) {
	limit = pagination.ClampLimit(limit, 50, 100)
	var afterTime *time.Time
	var afterID *uuid.UUID
	if !after.Zero() {
		t := after.Time
		id := after.UUID()
		afterTime, afterID = &t, &id
	}
	rows, err := r.pool.Query(ctx, `
		SELECT p.id::text, p.thread_id, p.body, p.quoted_experience_id, p.created_at,
		       p.reply_to_post_id, left(parent.body, 120), COALESCE(p.account_id = $2, FALSE),
		       p.updated_at > p.created_at,
		       p.id = (SELECT opening.id FROM forum_posts opening WHERE opening.thread_id = t.id
		               ORDER BY opening.created_at, opening.id LIMIT 1)
		FROM forum_posts p
		JOIN forum_threads t ON t.id = p.thread_id AND t.status IN ('published', 'locked')
		JOIN forum_spaces f ON f.id = t.space_id AND f.is_active = TRUE
		LEFT JOIN forum_posts parent ON parent.id = p.reply_to_post_id
		    AND parent.thread_id = p.thread_id AND parent.status = 'published'
		WHERE p.thread_id = $1 AND p.status = 'published'
		  AND ($3::timestamptz IS NULL OR (p.created_at, p.id) > ($3::timestamptz, $4::uuid))
		  AND (
			f.space_type = 'global'
			OR ($2::uuid IS NOT NULL AND f.space_type = 'annual' AND EXISTS (
				SELECT 1 FROM applications a JOIN accounts ac ON ac.id = a.account_id
				WHERE a.account_id = $2 AND ac.identity_status = 'student' AND a.academic_year = f.academic_year AND a.status = 'confirmed'
			))
			OR ($2::uuid IS NOT NULL AND f.space_type = 'school_program' AND EXISTS (
				SELECT 1 FROM applications a
				WHERE a.account_id = $2 AND a.academic_year = f.academic_year AND a.school_code = f.school_code
				  AND a.program_code = f.program_code AND a.status = 'confirmed'
			))
		  )
		ORDER BY p.created_at ASC, p.id ASC
		LIMIT $5
	`, threadID, accountID, afterTime, afterID, limit)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	result := make([]Post, 0)
	for rows.Next() {
		var post Post
		var idText string
		if err := rows.Scan(&idText, &post.ThreadID, &post.Body, &post.QuotedExperienceID, &post.CreatedAt, &post.ReplyToPostID, &post.ReplyExcerpt, &post.Mine, &post.Edited, &post.Opening); err != nil {
			return nil, "", err
		}
		post.ID, err = uuid.Parse(idText)
		if err != nil {
			return nil, "", err
		}
		result = append(result, post)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	if err := r.attachPostReactions(ctx, result, accountID); err != nil {
		return nil, "", err
	}
	var next string
	if n := len(result); n > 0 {
		last := result[n-1]
		next = pagination.Next(n, limit, last.CreatedAt, last.ID)
	}
	return result, next, nil
}

func (r *PostgresRepository) CreateThread(ctx context.Context, accountID, spaceID uuid.UUID, title, body string) (Thread, Post, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Thread{}, Post{}, fmt.Errorf("begin forum thread: %w", err)
	}
	defer tx.Rollback(ctx)
	var threadIDText, postIDText string
	var thread Thread
	var post Post
	err = tx.QueryRow(ctx, `
		INSERT INTO forum_threads (space_id, account_id, title)
		SELECT $1, $2, $3
		WHERE EXISTS (
			SELECT 1
			FROM forum_spaces f
			WHERE f.id = $1 AND f.is_active = TRUE
			  AND (
				-- The global space has no join step: any authenticated account
				-- can post. annual/school_program still gate on an active
				-- forum_memberships row (via the explicit join/leave endpoints)
				-- plus a confirmed application for that scope.
				f.space_type = 'global'
				OR (f.space_type = 'annual' AND EXISTS (
					SELECT 1 FROM forum_memberships m
					WHERE m.account_id = $2 AND m.space_id = f.id AND m.status = 'active'
				) AND EXISTS (
					SELECT 1 FROM applications a
					JOIN accounts ac ON ac.id = a.account_id
					WHERE a.account_id = $2 AND ac.identity_status = 'student'
					  AND a.academic_year = f.academic_year AND a.status = 'confirmed'
				))
				OR (f.space_type = 'school_program' AND EXISTS (
					SELECT 1 FROM forum_memberships m
					WHERE m.account_id = $2 AND m.space_id = f.id AND m.status = 'active'
				) AND EXISTS (
					SELECT 1 FROM applications a
					WHERE a.account_id = $2 AND a.academic_year = f.academic_year
					  AND a.school_code = f.school_code AND a.program_code = f.program_code
					  AND a.status = 'confirmed'
				))
			  )
		)
		RETURNING id::text, space_id, title, created_at, updated_at
	`, spaceID, accountID, title).Scan(&threadIDText, &thread.SpaceID, &thread.Title, &thread.CreatedAt, &thread.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Thread{}, Post{}, ErrForbidden
	}
	if err != nil {
		return Thread{}, Post{}, mapContentError(err)
	}
	thread.ID, err = uuid.Parse(threadIDText)
	if err != nil {
		return Thread{}, Post{}, err
	}
	err = tx.QueryRow(ctx, `INSERT INTO forum_posts (thread_id, account_id, body) VALUES ($1, $2, $3) RETURNING id::text, thread_id, body, created_at`, thread.ID, accountID, body).Scan(&postIDText, &post.ThreadID, &post.Body, &post.CreatedAt)
	if err != nil {
		return Thread{}, Post{}, fmt.Errorf("create first forum post: %w", err)
	}
	post.ID, err = uuid.Parse(postIDText)
	if err != nil {
		return Thread{}, Post{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Thread{}, Post{}, err
	}
	return thread, post, nil
}

func (r *PostgresRepository) CreatePost(ctx context.Context, accountID, threadID uuid.UUID, body string, quote, replyTo *uuid.UUID) (Post, error) {
	var post Post
	var idText string
	err := r.pool.QueryRow(ctx, `
		INSERT INTO forum_posts (thread_id, account_id, body, quoted_experience_id, reply_to_post_id)
		SELECT $1, $2, $3, $4, $5
		WHERE EXISTS (
			SELECT 1 FROM forum_threads t
			JOIN forum_spaces f ON f.id = t.space_id AND f.is_active = TRUE
			WHERE t.id = $1 AND t.status = 'published'
			  AND (
				-- See CreateThread: the global space needs no join step.
				f.space_type = 'global'
				OR (f.space_type = 'annual' AND EXISTS (
					SELECT 1 FROM forum_memberships m
					WHERE m.account_id = $2 AND m.space_id = f.id AND m.status = 'active'
				) AND EXISTS (
					SELECT 1 FROM applications a
					JOIN accounts ac ON ac.id = a.account_id
					WHERE a.account_id = $2 AND ac.identity_status = 'student'
					  AND a.academic_year = f.academic_year AND a.status = 'confirmed'
				))
				OR (f.space_type = 'school_program' AND EXISTS (
					SELECT 1 FROM forum_memberships m
					WHERE m.account_id = $2 AND m.space_id = f.id AND m.status = 'active'
				) AND EXISTS (
					SELECT 1 FROM applications a
					WHERE a.account_id = $2 AND a.academic_year = f.academic_year
					  AND a.school_code = f.school_code AND a.program_code = f.program_code
					  AND a.status = 'confirmed'
				))
			  )
			  AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM experiences e WHERE e.id = $4 AND e.visibility = 'published'))
			  AND ($5::uuid IS NULL OR EXISTS (
				SELECT 1 FROM forum_posts parent
				WHERE parent.id = $5 AND parent.thread_id = $1 AND parent.status = 'published'
			  ))
			FOR SHARE OF t
		)
		RETURNING id::text, thread_id, body, quoted_experience_id, created_at
	`, threadID, accountID, body, quote, replyTo).Scan(&idText, &post.ThreadID, &post.Body, &post.QuotedExperienceID, &post.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Post{}, ErrForbidden
	}
	if err != nil {
		return Post{}, mapContentError(err)
	}
	post.ID, err = uuid.Parse(idText)
	post.ReplyToPostID = replyTo
	post.Mine = true
	return post, err
}

func (r *PostgresRepository) UpdateOwnPost(ctx context.Context, accountID, postID uuid.UUID, body string) error {
	result, err := r.pool.Exec(ctx, `
		UPDATE forum_posts p SET body = $3,
			updated_at = CASE WHEN p.body = $3 THEN p.updated_at ELSE now() END
		FROM forum_threads t
		JOIN forum_spaces f ON f.id = t.space_id AND f.is_active
		WHERE p.id = $2 AND p.account_id = $1 AND p.status = 'published'
		  AND t.id = p.thread_id AND t.status = 'published'
	`, accountID, postID, body)
	if err != nil {
		return mapContentError(err)
	}
	if result.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *PostgresRepository) WithdrawOwnPost(ctx context.Context, accountID, postID uuid.UUID) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var threadID uuid.UUID
	var opening bool
	err = tx.QueryRow(ctx, `
		SELECT t.id, p.id = (
			SELECT first_post.id FROM forum_posts first_post WHERE first_post.thread_id = t.id
			ORDER BY first_post.created_at, first_post.id LIMIT 1
		)
		FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id
		WHERE p.id = $2 AND p.account_id = $1 AND p.status = 'published'
		  AND t.status IN ('published', 'locked')
		FOR UPDATE OF t, p
	`, accountID, postID).Scan(&threadID, &opening)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE forum_posts SET status = 'removed', updated_at = now() WHERE id = $1`, postID); err != nil {
		return mapContentError(err)
	}
	if opening {
		if _, err := tx.Exec(ctx, `UPDATE forum_threads SET status = 'removed' WHERE id = $1`, threadID); err != nil {
			return mapContentError(err)
		}
	}
	return tx.Commit(ctx)
}

// AdminListThreads returns every thread across every space — including
// locked/removed ones, which the public ListThreads hides — newest first,
// with the poster's account id and username attached for moderation.
func (r *PostgresRepository) AdminListThreads(ctx context.Context, limit int, after pagination.Cursor) ([]AdminThread, string, error) {
	limit = pagination.ClampLimit(limit, 50, 100)
	var afterTime *time.Time
	var afterID *uuid.UUID
	if !after.Zero() {
		t := after.Time
		id := after.UUID()
		afterTime, afterID = &t, &id
	}
	rows, err := r.pool.Query(ctx, `
		SELECT t.id::text, t.space_id, t.title, t.status, t.account_id, a.username, t.created_at, t.updated_at
		FROM forum_threads t
		JOIN accounts a ON a.id = t.account_id
		WHERE ($1::timestamptz IS NULL OR (t.created_at, t.id) < ($1::timestamptz, $2::uuid))
		ORDER BY t.created_at DESC, t.id DESC
		LIMIT $3
	`, afterTime, afterID, limit)
	if err != nil {
		return nil, "", fmt.Errorf("admin list forum threads: %w", err)
	}
	defer rows.Close()
	result := make([]AdminThread, 0)
	for rows.Next() {
		var thread AdminThread
		var idText string
		if err := rows.Scan(&idText, &thread.SpaceID, &thread.Title, &thread.Status, &thread.AccountID, &thread.AuthorUsername, &thread.CreatedAt, &thread.UpdatedAt); err != nil {
			return nil, "", fmt.Errorf("scan admin forum thread: %w", err)
		}
		thread.ID, err = uuid.Parse(idText)
		if err != nil {
			return nil, "", err
		}
		result = append(result, thread)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	var next string
	if n := len(result); n > 0 {
		last := result[n-1]
		next = pagination.Next(n, limit, last.CreatedAt, last.ID)
	}
	return result, next, nil
}

// AdminListPosts returns every post in a thread — including removed ones —
// oldest first, with the poster's account id and username attached.
func (r *PostgresRepository) AdminListPosts(ctx context.Context, threadID uuid.UUID) ([]AdminPost, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT p.id::text, p.thread_id, p.body, p.quoted_experience_id, p.status, p.account_id, a.username, p.created_at
		FROM forum_posts p
		JOIN accounts a ON a.id = p.account_id
		WHERE p.thread_id = $1
		ORDER BY p.created_at ASC, p.id ASC
	`, threadID)
	if err != nil {
		return nil, fmt.Errorf("admin list forum posts: %w", err)
	}
	defer rows.Close()
	result := make([]AdminPost, 0)
	for rows.Next() {
		var post AdminPost
		var idText string
		if err := rows.Scan(&idText, &post.ThreadID, &post.Body, &post.QuotedExperienceID, &post.Status, &post.AccountID, &post.AuthorUsername, &post.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan admin forum post: %w", err)
		}
		post.ID, err = uuid.Parse(idText)
		if err != nil {
			return nil, err
		}
		result = append(result, post)
	}
	return result, rows.Err()
}

// SetThreadStatus is the moderation entry point for locking/unlocking or
// soft-deleting a thread. status must be one of the ThreadStatus* constants;
// handler callers pass a fixed literal, never raw client input, so there is
// no injection surface here — the check only guards against programmer error.
func (r *PostgresRepository) SetThreadStatus(ctx context.Context, threadID uuid.UUID, status string) error {
	switch status {
	case ThreadStatusPublished, ThreadStatusLocked, ThreadStatusRemoved, ThreadStatusArchived:
	default:
		return ErrInvalidStatus
	}
	tag, err := r.pool.Exec(ctx, `UPDATE forum_threads SET status = $2 WHERE id = $1`, threadID, status)
	if err != nil {
		return fmt.Errorf("set forum thread status: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// SetPostStatus is the moderation entry point for soft-deleting (or
// restoring) a single post. See SetThreadStatus for the status-value note.
func (r *PostgresRepository) SetPostStatus(ctx context.Context, postID uuid.UUID, status string) error {
	switch status {
	case PostStatusPublished, PostStatusRemoved, PostStatusArchived:
	default:
		return ErrInvalidStatus
	}
	tag, err := r.pool.Exec(ctx, `UPDATE forum_posts SET status = $2 WHERE id = $1`, postID, status)
	if err != nil {
		return fmt.Errorf("set forum post status: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *PostgresRepository) CreateExperience(ctx context.Context, accountID uuid.UUID, input CreateExperienceInput) (Experience, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Experience{}, err
	}
	defer tx.Rollback(ctx)
	var experienceIDText, revisionIDText string
	var experience Experience
	err = tx.QueryRow(ctx, `INSERT INTO experiences (author_account_id) VALUES ($1) RETURNING id::text, visibility, created_at, updated_at`, accountID).Scan(&experienceIDText, &experience.Visibility, &experience.CreatedAt, &experience.UpdatedAt)
	if err != nil {
		return Experience{}, err
	}
	experience.ID, err = uuid.Parse(experienceIDText)
	if err != nil {
		return Experience{}, err
	}
	thumbnail, thumbnailKey, err := resolveThumbnail(ctx, tx, accountID, input.Thumbnail)
	if err != nil {
		return Experience{}, err
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO experience_revisions (experience_id, version_number, title, body, author_type, admission_outcome, review_status, summary, thumbnail_source, thumbnail_key)
		VALUES ($1, 1, $2, $3, $4, $5, 'draft', $6, $7, $8)
		RETURNING id::text
	`, experience.ID, input.Title, input.Body, emptyDash(input.AuthorType), emptyDash(input.AdmissionOutcome), input.Summary, thumbnail.Source, thumbnailKey).Scan(&revisionIDText)
	if err != nil {
		return Experience{}, err
	}
	experience.CurrentRevisionID, err = uuid.Parse(revisionIDText)
	if err != nil {
		return Experience{}, err
	}
	experience.RevisionNumber = 1
	experience.Title, experience.Body = input.Title, input.Body
	experience.AuthorType, experience.AdmissionOutcome = emptyDash(input.AuthorType), emptyDash(input.AdmissionOutcome)
	experience.Tags = append([]string{}, input.Tags...)
	experience.Summary, experience.Thumbnail = input.Summary, thumbnail
	if err := insertExperienceTags(ctx, tx, experience.CurrentRevisionID, input.Tags); err != nil {
		return Experience{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO experience_revision_events (revision_id, actor_account_id, action, to_status) VALUES ($1, $2, 'created', 'draft')`, experience.CurrentRevisionID, accountID); err != nil {
		return Experience{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Experience{}, err
	}
	return experience, nil
}

func (r *PostgresRepository) CreateRevision(ctx context.Context, accountID, experienceID uuid.UUID, input CreateRevisionInput) (Experience, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Experience{}, err
	}
	defer tx.Rollback(ctx)
	var ownerID uuid.UUID
	err = tx.QueryRow(ctx, `SELECT id FROM experiences WHERE id = $1 AND author_account_id = $2 FOR UPDATE`, experienceID, accountID).Scan(&ownerID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Experience{}, ErrForbidden
	}
	if err != nil {
		return Experience{}, err
	}
	thumbnail, thumbnailKey, err := resolveThumbnail(ctx, tx, accountID, input.Thumbnail)
	if err != nil {
		return Experience{}, err
	}
	var revisionIDText string
	err = tx.QueryRow(ctx, `
		INSERT INTO experience_revisions (experience_id, version_number, title, body, author_type, admission_outcome, review_status, summary, thumbnail_source, thumbnail_key)
		VALUES ($1, (SELECT COALESCE(MAX(version_number), 0) + 1 FROM experience_revisions WHERE experience_id = $1), $2, $3, $4, $5, 'draft', $6, $7, $8)
		RETURNING id::text
	`, experienceID, input.Title, input.Body, emptyDash(input.AuthorType), emptyDash(input.AdmissionOutcome), input.Summary, thumbnail.Source, thumbnailKey).Scan(&revisionIDText)
	if err != nil {
		return Experience{}, mapContentError(err)
	}
	revisionID, err := uuid.Parse(revisionIDText)
	if err != nil {
		return Experience{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO experience_revision_events (revision_id, actor_account_id, action, to_status) VALUES ($1, $2, 'created', 'draft')`, revisionID, accountID); err != nil {
		return Experience{}, err
	}
	if err := insertExperienceTags(ctx, tx, revisionID, input.Tags); err != nil {
		return Experience{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Experience{}, err
	}
	return r.GetExperience(ctx, &accountID, experienceID)
}

func (r *PostgresRepository) SubmitRevision(ctx context.Context, accountID, revisionID uuid.UUID) (Experience, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Experience{}, err
	}
	defer tx.Rollback(ctx)
	var experienceID uuid.UUID
	var oldStatus, body string
	err = tx.QueryRow(ctx, `
		SELECT r.experience_id, r.review_status, r.body
		FROM experience_revisions r JOIN experiences e ON e.id = r.experience_id
		WHERE r.id = $1 AND e.author_account_id = $2 FOR UPDATE
	`, revisionID, accountID).Scan(&experienceID, &oldStatus, &body)
	if errors.Is(err, pgx.ErrNoRows) {
		return Experience{}, ErrNotFound
	}
	if err != nil {
		return Experience{}, err
	}
	if oldStatus != "draft" && oldStatus != "rejected" {
		return Experience{}, ErrInvalidStatus
	}
	if err := CheckLinkDensity(body); err != nil {
		return Experience{}, err
	}
	if _, err := tx.Exec(ctx, `UPDATE experience_revisions SET review_status = 'pending_review', rejection_reason = NULL WHERE id = $1`, revisionID); err != nil {
		return Experience{}, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO experience_revision_events (revision_id, actor_account_id, action, from_status, to_status) VALUES ($1, $2, 'submitted', $3, 'pending_review')`, revisionID, accountID, oldStatus); err != nil {
		return Experience{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Experience{}, err
	}
	return r.GetExperience(ctx, &accountID, experienceID)
}

func (r *PostgresRepository) UnpublishExperience(ctx context.Context, accountID, experienceID uuid.UUID) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var visibility string
	var revisionID uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT COALESCE(e.current_public_revision_id, (
			SELECT r.id FROM experience_revisions r
			WHERE r.experience_id = e.id
			ORDER BY r.version_number DESC
			LIMIT 1
		)), e.visibility
		FROM experiences e
		WHERE e.id = $1 AND e.author_account_id = $2
		FOR UPDATE
	`, experienceID, accountID).Scan(&revisionID, &visibility)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if visibility == "unpublished" {
		return tx.Commit(ctx)
	}
	if _, err := tx.Exec(ctx, `UPDATE experiences SET visibility = 'unpublished' WHERE id = $1`, experienceID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO experience_revision_events
			(revision_id, actor_account_id, action, from_status, to_status, reason)
		VALUES ($1, $2, 'unpublished', $3, 'unpublished', 'author unpublished experience')
	`, revisionID, accountID, visibility); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (r *PostgresRepository) ListPublishedExperiences(ctx context.Context, limit int, after pagination.Cursor) ([]Experience, string, error) {
	limit = pagination.ClampLimit(limit, 50, 100)
	var afterTime *time.Time
	var afterID *uuid.UUID
	if !after.Zero() {
		t := after.Time
		id := after.UUID()
		afterTime, afterID = &t, &id
	}
	rows, err := r.pool.Query(ctx, experienceSelect+`
		WHERE e.visibility = 'published' AND r.review_status = 'approved'
		  AND ($2::timestamptz IS NULL OR (e.updated_at, e.id) < ($2::timestamptz, $3::uuid))
		ORDER BY e.updated_at DESC, e.id DESC
		LIMIT $1`, limit, afterTime, afterID)
	if err != nil {
		return nil, "", err
	}
	defer rows.Close()
	items, err := scanExperiences(rows)
	if err != nil {
		return nil, "", err
	}
	if err := r.attachExperienceReactions(ctx, items, nil); err != nil {
		return nil, "", err
	}
	if err := r.attachExperienceTags(ctx, items); err != nil {
		return nil, "", err
	}
	var next string
	if n := len(items); n > 0 {
		last := items[n-1]
		next = pagination.Next(n, limit, last.UpdatedAt, last.ID)
	}
	return items, next, nil
}

// AdminListExperienceRevisions returns article revisions for moderation. A
// status of "" includes every revision; otherwise the caller must pass one
// of the database's review_status values.
func (r *PostgresRepository) AdminListExperienceRevisions(ctx context.Context, status string, limit int, after pagination.Cursor) ([]AdminExperienceRevision, string, error) {
	limit = pagination.ClampLimit(limit, 20, 20)
	var afterTime *time.Time
	var afterID *uuid.UUID
	if !after.Zero() {
		t := after.Time
		id := after.UUID()
		afterTime, afterID = &t, &id
	}
	rows, err := r.pool.Query(ctx, `
		SELECT r.id::text, e.id::text, e.author_account_id, a.username, e.visibility,
		       r.review_status, COALESCE(r.rejection_reason, ''), r.title, left(r.body, 600),
		       r.author_type, r.admission_outcome, r.version_number, r.created_at, r.updated_at,
		       r.summary, r.thumbnail_source, `+thumbnailIDColumn+`
		FROM experience_revisions r
		JOIN experiences e ON e.id = r.experience_id
		JOIN accounts a ON a.id = e.author_account_id
		WHERE ($1 = '' OR r.review_status = $1)
		  AND ($2::timestamptz IS NULL OR (r.created_at, r.id) < ($2::timestamptz, $3::uuid))
		ORDER BY r.created_at DESC, r.id DESC
		LIMIT $4
	`, status, afterTime, afterID, limit)
	if err != nil {
		return nil, "", fmt.Errorf("admin list experience revisions: %w", err)
	}
	defer rows.Close()

	result := make([]AdminExperienceRevision, 0)
	for rows.Next() {
		var item AdminExperienceRevision
		var revisionIDText, experienceIDText, thumbnailSource string
		var thumbnailID *uuid.UUID
		if err := rows.Scan(&revisionIDText, &experienceIDText, &item.AccountID, &item.AuthorUsername,
			&item.Visibility, &item.ReviewStatus, &item.RejectionReason, &item.Title, &item.BodyPreview,
			&item.AuthorType, &item.AdmissionOutcome, &item.RevisionNumber, &item.CreatedAt, &item.UpdatedAt,
			&item.Summary, &thumbnailSource, &thumbnailID); err != nil {
			return nil, "", fmt.Errorf("scan admin experience revision: %w", err)
		}
		item.Thumbnail = ThumbnailFromColumns(thumbnailSource, thumbnailID)
		item.ID, err = uuid.Parse(revisionIDText)
		if err != nil {
			return nil, "", err
		}
		item.ExperienceID, err = uuid.Parse(experienceIDText)
		if err != nil {
			return nil, "", err
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		return nil, "", err
	}
	if err := r.attachRevisionTags(ctx, result); err != nil {
		return nil, "", err
	}
	var next string
	if n := len(result); n > 0 {
		last := result[n-1]
		next = pagination.Next(n, limit, last.CreatedAt, last.ID)
	}
	return result, next, nil
}

// AdminGetExperienceRevision returns the full body for the admin's deliberate
// review step. The list endpoint only returns a short preview.
func (r *PostgresRepository) AdminGetExperienceRevision(ctx context.Context, revisionID uuid.UUID) (AdminExperienceRevision, error) {
	var item AdminExperienceRevision
	var revisionIDText, experienceIDText, thumbnailSource string
	var thumbnailID *uuid.UUID
	err := r.pool.QueryRow(ctx, `
		SELECT r.id::text, e.id::text, e.author_account_id, a.username, e.visibility,
		       r.review_status, COALESCE(r.rejection_reason, ''), r.title, r.body,
		       r.author_type, r.admission_outcome, r.version_number, r.created_at, r.updated_at,
		       r.summary, r.thumbnail_source, `+thumbnailIDColumn+`
		FROM experience_revisions r
		JOIN experiences e ON e.id = r.experience_id
		JOIN accounts a ON a.id = e.author_account_id
		WHERE r.id = $1
	`, revisionID).Scan(&revisionIDText, &experienceIDText, &item.AccountID, &item.AuthorUsername,
		&item.Visibility, &item.ReviewStatus, &item.RejectionReason, &item.Title, &item.Body,
		&item.AuthorType, &item.AdmissionOutcome, &item.RevisionNumber, &item.CreatedAt, &item.UpdatedAt,
		&item.Summary, &thumbnailSource, &thumbnailID)
	if errors.Is(err, pgx.ErrNoRows) {
		return AdminExperienceRevision{}, ErrNotFound
	}
	item.Thumbnail = ThumbnailFromColumns(thumbnailSource, thumbnailID)
	if err != nil {
		return AdminExperienceRevision{}, fmt.Errorf("admin get experience revision: %w", err)
	}
	item.ID, err = uuid.Parse(revisionIDText)
	if err != nil {
		return AdminExperienceRevision{}, err
	}
	item.ExperienceID, err = uuid.Parse(experienceIDText)
	if err != nil {
		return AdminExperienceRevision{}, err
	}
	items := []AdminExperienceRevision{item}
	if err := r.attachRevisionTags(ctx, items); err != nil {
		return AdminExperienceRevision{}, err
	}
	return items[0], nil
}

// attachRevisionTags fills each moderated revision's own tags, which can
// differ from the tags of the currently published revision.
func (r *PostgresRepository) attachRevisionTags(ctx context.Context, items []AdminExperienceRevision) error {
	revisionIDs := make([]uuid.UUID, 0, len(items))
	for i := range items {
		revisionIDs = append(revisionIDs, items[i].ID)
		items[i].Tags = []string{}
	}
	if len(revisionIDs) == 0 {
		return nil
	}
	rows, err := r.pool.Query(ctx, `SELECT revision_id, tag FROM experience_revision_tags WHERE revision_id = ANY($1::uuid[]) ORDER BY tag`, revisionIDs)
	if err != nil {
		return fmt.Errorf("admin experience revision tags: %w", err)
	}
	defer rows.Close()
	byRevision := make(map[uuid.UUID][]string, len(items))
	for rows.Next() {
		var revisionID uuid.UUID
		var tag string
		if err := rows.Scan(&revisionID, &tag); err != nil {
			return err
		}
		byRevision[revisionID] = append(byRevision[revisionID], tag)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range items {
		if tags := byRevision[items[i].ID]; tags != nil {
			items[i].Tags = tags
		}
	}
	return nil
}

func (r *PostgresRepository) GetExperience(ctx context.Context, accountID *uuid.UUID, experienceID uuid.UUID) (Experience, error) {
	var owner any
	if accountID != nil {
		owner = *accountID
	}
	rows, err := r.pool.Query(ctx, `
		SELECT e.id::text, e.visibility, r.id, r.title, r.body, r.author_type, r.admission_outcome,
		       r.version_number, e.created_at, e.updated_at,
		       r.summary, r.thumbnail_source, `+thumbnailIDColumn+`
		FROM experiences e
		JOIN LATERAL (
			SELECT r.*
			FROM experience_revisions r
			WHERE r.experience_id = e.id
			  AND ((e.visibility = 'published' AND r.id = e.current_public_revision_id AND r.review_status = 'approved')
			       OR ($2::uuid IS NOT NULL AND e.author_account_id = $2))
			ORDER BY r.version_number DESC
			LIMIT 1
		) r ON TRUE
		WHERE e.id = $1
	`, experienceID, owner)
	if err != nil {
		return Experience{}, err
	}
	defer rows.Close()
	items, err := scanExperiences(rows)
	if err != nil {
		return Experience{}, err
	}
	if len(items) == 0 {
		return Experience{}, ErrNotFound
	}
	if err := r.attachExperienceReactions(ctx, items, accountID); err != nil {
		return Experience{}, err
	}
	if err := r.attachExperienceTags(ctx, items); err != nil {
		return Experience{}, err
	}
	return items[0], nil
}

func insertExperienceTags(ctx context.Context, tx pgx.Tx, revisionID uuid.UUID, tags []string) error {
	for _, tag := range tags {
		if _, err := tx.Exec(ctx, `INSERT INTO experience_revision_tags (revision_id, tag) VALUES ($1, $2)`, revisionID, tag); err != nil {
			return err
		}
	}
	return nil
}

func (r *PostgresRepository) attachExperienceTags(ctx context.Context, items []Experience) error {
	if len(items) == 0 {
		return nil
	}
	revisionIDs := make([]uuid.UUID, 0, len(items))
	for i := range items {
		revisionIDs = append(revisionIDs, items[i].CurrentRevisionID)
		items[i].Tags = []string{}
	}
	rows, err := r.pool.Query(ctx, `SELECT revision_id, tag FROM experience_revision_tags WHERE revision_id = ANY($1::uuid[]) ORDER BY tag`, revisionIDs)
	if err != nil {
		return err
	}
	defer rows.Close()
	byRevision := make(map[uuid.UUID][]string, len(items))
	for rows.Next() {
		var revisionID uuid.UUID
		var tag string
		if err := rows.Scan(&revisionID, &tag); err != nil {
			return err
		}
		byRevision[revisionID] = append(byRevision[revisionID], tag)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range items {
		if tags := byRevision[items[i].CurrentRevisionID]; tags != nil {
			items[i].Tags = tags
		}
	}
	return nil
}

func (r *PostgresRepository) getLatestExperience(ctx context.Context, experienceID uuid.UUID) (Experience, error) {
	var item Experience
	var idText, thumbnailSource string
	var thumbnailID *uuid.UUID
	err := r.pool.QueryRow(ctx, `
		SELECT e.id::text, e.visibility, r.id, r.title, r.body, r.author_type, r.admission_outcome,
		       r.version_number, e.created_at, e.updated_at,
		       r.summary, r.thumbnail_source, `+thumbnailIDColumn+`
		FROM experiences e
		JOIN LATERAL (
			SELECT r.*
			FROM experience_revisions r
			WHERE r.experience_id = e.id
			ORDER BY r.version_number DESC
			LIMIT 1
		) r ON TRUE
		WHERE e.id = $1
	`, experienceID).Scan(&idText, &item.Visibility, &item.CurrentRevisionID, &item.Title, &item.Body,
		&item.AuthorType, &item.AdmissionOutcome, &item.RevisionNumber, &item.CreatedAt, &item.UpdatedAt,
		&item.Summary, &thumbnailSource, &thumbnailID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Experience{}, ErrNotFound
	}
	if err != nil {
		return Experience{}, err
	}
	item.Thumbnail = ThumbnailFromColumns(thumbnailSource, thumbnailID)
	item.ID, err = uuid.Parse(idText)
	if err != nil {
		return Experience{}, err
	}
	return item, nil
}

func (r *PostgresRepository) ReviewExperience(ctx context.Context, adminID, revisionID uuid.UUID, input ReviewInput) (Experience, error) {
	isAdmin, err := r.IsAdmin(ctx, adminID)
	if err != nil {
		return Experience{}, err
	}
	if !isAdmin {
		return Experience{}, ErrAdminRequired
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Experience{}, err
	}
	defer tx.Rollback(ctx)
	var experienceID uuid.UUID
	var oldStatus string
	err = tx.QueryRow(ctx, `SELECT experience_id, review_status FROM experience_revisions WHERE id = $1 FOR UPDATE`, revisionID).Scan(&experienceID, &oldStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return Experience{}, ErrNotFound
	}
	if err != nil {
		return Experience{}, err
	}
	if oldStatus != "pending_review" {
		return Experience{}, ErrInvalidStatus
	}
	newStatus := "rejected"
	action := "rejected"
	if input.Approved {
		newStatus, action = "approved", "approved"
	}
	if _, err := tx.Exec(ctx, `UPDATE experience_revisions SET review_status = $2, rejection_reason = NULLIF($3, ''), reviewed_by = $4, reviewed_at = CURRENT_TIMESTAMP WHERE id = $1`, revisionID, newStatus, input.Reason, adminID); err != nil {
		return Experience{}, err
	}
	if input.Approved {
		if _, err := tx.Exec(ctx, `UPDATE experiences SET current_public_revision_id = $2, visibility = 'published' WHERE id = $1`, experienceID, revisionID); err != nil {
			return Experience{}, err
		}
	}
	if _, err := tx.Exec(ctx, `INSERT INTO experience_revision_events (revision_id, actor_account_id, action, from_status, to_status, reason) VALUES ($1, $2, $3, $4, $5, $6)`, revisionID, adminID, action, oldStatus, newStatus, input.Reason); err != nil {
		return Experience{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Experience{}, err
	}
	experience, err := r.GetExperience(ctx, nil, experienceID)
	if err == nil {
		return experience, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return Experience{}, err
	}
	// A first revision that is rejected has no public revision yet. The
	// review transaction succeeded, so return the latest private revision to
	// the administrator instead of turning a successful review into a 404.
	return r.getLatestExperience(ctx, experienceID)
}

// thumbnailIDColumn selects the attached upload's id for revision alias r.
const thumbnailIDColumn = `(SELECT et.id FROM experience_thumbnails et WHERE et.storage_key = r.thumbnail_key)`

const experienceSelect = `
	SELECT e.id::text, e.visibility, e.current_public_revision_id,
	       r.title, r.body, r.author_type, r.admission_outcome, r.version_number,
	       e.created_at, e.updated_at,
	       r.summary, r.thumbnail_source, ` + thumbnailIDColumn + `
	FROM experiences e
	JOIN experience_revisions r ON r.id = e.current_public_revision_id`

func scanExperiences(rows pgx.Rows) ([]Experience, error) {
	result := make([]Experience, 0)
	for rows.Next() {
		var item Experience
		var idText, thumbnailSource string
		var thumbnailID *uuid.UUID
		if err := rows.Scan(&idText, &item.Visibility, &item.CurrentRevisionID, &item.Title, &item.Body, &item.AuthorType, &item.AdmissionOutcome, &item.RevisionNumber, &item.CreatedAt, &item.UpdatedAt, &item.Summary, &thumbnailSource, &thumbnailID); err != nil {
			return nil, err
		}
		item.Thumbnail = ThumbnailFromColumns(thumbnailSource, thumbnailID)
		var err error
		item.ID, err = uuid.Parse(idText)
		if err != nil {
			return nil, err
		}
		result = append(result, item)
	}
	return result, rows.Err()
}

// resolveThumbnail maps the requested thumbnail choice to the stored source
// and storage key. An upload must belong to the author; anything else is
// ErrInvalidThumbnail.
func resolveThumbnail(ctx context.Context, tx pgx.Tx, accountID uuid.UUID, requested *ExperienceThumbnail) (ExperienceThumbnail, *string, error) {
	if requested == nil {
		return ExperienceThumbnail{Source: ThumbnailSourceBody}, nil, nil
	}
	switch requested.Source {
	case ThumbnailSourceBody, ThumbnailSourceNone:
		return ExperienceThumbnail{Source: requested.Source}, nil, nil
	case ThumbnailSourceUpload:
	default:
		return ExperienceThumbnail{}, nil, ErrInvalidThumbnail
	}
	thumbnailID, err := ThumbnailIDFromURL(requested.URL)
	if err != nil {
		return ExperienceThumbnail{}, nil, err
	}
	var storageKey string
	err = tx.QueryRow(ctx, `SELECT storage_key FROM experience_thumbnails WHERE id = $1 AND account_id = $2`, thumbnailID, accountID).Scan(&storageKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return ExperienceThumbnail{}, nil, ErrInvalidThumbnail
	}
	if err != nil {
		return ExperienceThumbnail{}, nil, err
	}
	return ExperienceThumbnail{Source: ThumbnailSourceUpload, URL: ThumbnailURL(thumbnailID)}, &storageKey, nil
}

// CreateExperienceThumbnail records an uploaded thumbnail before any revision
// uses it.
func (r *PostgresRepository) CreateExperienceThumbnail(ctx context.Context, accountID uuid.UUID, storageKey, mimeType string, size int64, sha256Hex string) (uuid.UUID, error) {
	var id uuid.UUID
	err := r.pool.QueryRow(ctx, `
		INSERT INTO experience_thumbnails (account_id, storage_key, mime_type, file_size_bytes, sha256_hex)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id
	`, accountID, storageKey, mimeType, size, sha256Hex).Scan(&id)
	if err != nil {
		return uuid.Nil, mapContentError(err)
	}
	return id, nil
}

// ExperienceThumbnailKey returns the storage key when the thumbnail is
// attached to a currently published, approved revision, or the viewer owns
// it or is an administrator. Every other case is ErrNotFound so the endpoint
// does not reveal unpublished uploads.
func (r *PostgresRepository) ExperienceThumbnailKey(ctx context.Context, viewer *uuid.UUID, thumbnailID uuid.UUID) (string, error) {
	var storageKey string
	err := r.pool.QueryRow(ctx, `
		SELECT t.storage_key
		FROM experience_thumbnails t
		WHERE t.id = $1
		  AND (
			EXISTS (
				SELECT 1
				FROM experience_revisions r
				JOIN experiences e ON e.current_public_revision_id = r.id
				WHERE r.thumbnail_key = t.storage_key AND r.thumbnail_source = 'upload'
				  AND e.visibility = 'published' AND r.review_status = 'approved'
			)
			OR ($2::uuid IS NOT NULL AND (
				t.account_id = $2
				OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = $2 AND ar.role = 'admin')
			))
		  )
	`, thumbnailID, viewer).Scan(&storageKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	return storageKey, nil
}

func (r *PostgresRepository) IsAdmin(ctx context.Context, accountID uuid.UUID) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM account_roles WHERE account_id = $1 AND role = 'admin')`, accountID).Scan(&exists)
	return exists, err
}

func emptyDash(value string) string {
	if value == "" {
		return "-"
	}
	return value
}

func mapContentError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23505":
			return ErrConflict
		case "23503":
			return ErrNotFound
		}
	}
	return err
}
