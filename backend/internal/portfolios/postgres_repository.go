package portfolios

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Repository interface {
	IsAdmin(context.Context, uuid.UUID) (bool, error)
	HasApprovedShare(context.Context, uuid.UUID, int) (bool, error)
	ListMine(context.Context, uuid.UUID) ([]Portfolio, error)
	GetMine(context.Context, uuid.UUID, uuid.UUID) (Portfolio, error)
	Create(context.Context, uuid.UUID, uuid.UUID, SaveData) (Portfolio, error)
	Update(context.Context, uuid.UUID, uuid.UUID, SaveData) (Portfolio, []string, error)
	Submit(context.Context, uuid.UUID, uuid.UUID) (Portfolio, error)
	Delete(context.Context, uuid.UUID, uuid.UUID) ([]string, error)
	Browse(context.Context, uuid.UUID, string, []string, bool) ([]Portfolio, error)
	PublicAccount(context.Context, string) (PublicAccount, error)
	ListUserPublic(context.Context, uuid.UUID, uuid.UUID) ([]Portfolio, error)
	GetAccess(context.Context, uuid.UUID) (Access, error)
	SetLike(context.Context, uuid.UUID, uuid.UUID, bool) (bool, error)
	SetSaved(context.Context, uuid.UUID, uuid.UUID, bool) error
	ListSaved(context.Context, uuid.UUID, bool, bool) ([]Portfolio, error)
	GetItemFile(context.Context, uuid.UUID) (ItemFile, error)
	ListAdmin(context.Context, uuid.UUID, AdminQuery) ([]Portfolio, error)
	Review(context.Context, uuid.UUID, uuid.UUID, bool, string) (Portfolio, error)
}

type PublicAccount struct {
	ID            uuid.UUID
	Visibility    string
	ShowPortfolio bool
}

type PostgresRepository struct {
	pool *pgxpool.Pool
}

func NewPostgresRepository(pool *pgxpool.Pool) (*PostgresRepository, error) {
	if pool == nil {
		return nil, errors.New("postgres pool is nil")
	}
	return &PostgresRepository{pool: pool}, nil
}

type queryer interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

// portfolioSelect reads portfolios with viewer-specific liked/saved flags.
// $1 is always the viewer account ID (uuid.Nil when signed out).
const portfolioSelect = `
	SELECT p.id, p.account_id, p.academic_year, p.school_name, p.program_name,
		p.visibility, p.review_status, p.rejection_reason, p.created_at, p.updated_at,
		a.username, COALESCE(NULLIF(btrim(pr.display_name), ''), a.username), pr.profile_slug,
		(SELECT COUNT(*) FROM portfolio_likes l WHERE l.portfolio_id = p.id),
		EXISTS (SELECT 1 FROM portfolio_likes l WHERE l.portfolio_id = p.id AND l.account_id = $1),
		EXISTS (SELECT 1 FROM saved_portfolios s WHERE s.portfolio_id = p.id AND s.account_id = $1)
	FROM portfolios p
	JOIN accounts a ON a.id = p.account_id
	LEFT JOIN account_profiles pr ON pr.account_id = p.account_id
`

const authorNameExpression = `COALESCE(NULLIF(btrim(pr.display_name), ''), a.username)`

func (r *PostgresRepository) IsAdmin(ctx context.Context, accountID uuid.UUID) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM account_roles WHERE account_id = $1 AND role = 'admin')`, accountID).Scan(&exists)
	return exists, err
}

func (r *PostgresRepository) HasApprovedShare(ctx context.Context, accountID uuid.UUID, year int) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `SELECT portfolio_exchange_share($1, $2::smallint)`, accountID, year).Scan(&exists)
	return exists, err
}

func (r *PostgresRepository) ListMine(ctx context.Context, accountID uuid.UUID) ([]Portfolio, error) {
	return listPortfolios(ctx, r.pool, portfolioSelect+` WHERE p.account_id = $1 ORDER BY p.updated_at DESC, p.id`, accountID)
}

func (r *PostgresRepository) GetMine(ctx context.Context, accountID, portfolioID uuid.UUID) (Portfolio, error) {
	return getPortfolio(ctx, r.pool, portfolioSelect+` WHERE p.account_id = $1 AND p.id = $2`, accountID, portfolioID)
}

func (r *PostgresRepository) Create(ctx context.Context, accountID, portfolioID uuid.UUID, data SaveData) (Portfolio, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Portfolio{}, fmt.Errorf("begin portfolio create: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `
		INSERT INTO portfolios (id, account_id, academic_year, school_name, program_name, visibility, review_status)
		VALUES ($1, $2, $3, $4, $5, $6, 'draft')
	`, portfolioID, accountID, data.AcademicYear, data.SchoolName, data.ProgramName, data.Visibility); err != nil {
		return Portfolio{}, mapError(err)
	}
	for position, item := range data.Items {
		if item.Existing || item.File == nil {
			return Portfolio{}, ErrValidation
		}
		if err := insertItem(ctx, tx, portfolioID, position, item); err != nil {
			return Portfolio{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Portfolio{}, fmt.Errorf("commit portfolio create: %w", err)
	}
	return r.GetMine(ctx, accountID, portfolioID)
}

// Update replaces the portfolio's fields and items and resets its review to
// draft. It returns the storage keys that are no longer referenced so the
// caller can remove them after the commit.
func (r *PostgresRepository) Update(ctx context.Context, accountID, portfolioID uuid.UUID, data SaveData) (Portfolio, []string, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Portfolio{}, nil, fmt.Errorf("begin portfolio update: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var fromStatus string
	err = tx.QueryRow(ctx, `SELECT review_status FROM portfolios WHERE id = $1 AND account_id = $2 FOR UPDATE`, portfolioID, accountID).Scan(&fromStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return Portfolio{}, nil, ErrNotFound
	}
	if err != nil {
		return Portfolio{}, nil, mapError(err)
	}

	current := map[uuid.UUID]string{}
	rows, err := tx.Query(ctx, `SELECT id, storage_key FROM portfolio_items WHERE portfolio_id = $1 FOR UPDATE`, portfolioID)
	if err != nil {
		return Portfolio{}, nil, mapError(err)
	}
	for rows.Next() {
		var id uuid.UUID
		var key string
		if err := rows.Scan(&id, &key); err != nil {
			rows.Close()
			return Portfolio{}, nil, err
		}
		current[id] = key
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return Portfolio{}, nil, err
	}

	kept := map[uuid.UUID]bool{}
	for _, item := range data.Items {
		if item.Existing {
			if _, ok := current[item.ID]; !ok {
				return Portfolio{}, nil, ErrValidation
			}
			kept[item.ID] = true
		}
	}
	var staleKeys []string
	for id, key := range current {
		if kept[id] {
			continue
		}
		if _, err := tx.Exec(ctx, `DELETE FROM portfolio_items WHERE id = $1`, id); err != nil {
			return Portfolio{}, nil, mapError(err)
		}
		staleKeys = append(staleKeys, key)
	}

	for position, item := range data.Items {
		if !item.Existing {
			if item.File == nil {
				return Portfolio{}, nil, ErrValidation
			}
			if err := insertItem(ctx, tx, portfolioID, position, item); err != nil {
				return Portfolio{}, nil, err
			}
			continue
		}
		if item.File == nil {
			_, err = tx.Exec(ctx, `
				UPDATE portfolio_items
				SET position = $2, name = $3,
					updated_at = CASE WHEN name <> $3 THEN CURRENT_TIMESTAMP ELSE updated_at END
				WHERE id = $1
			`, item.ID, position, item.Name)
		} else {
			_, err = tx.Exec(ctx, `
				UPDATE portfolio_items
				SET position = $2, name = $3, original_file_name = $4, storage_key = $5,
					mime_type = 'application/pdf', file_size_bytes = $6, sha256_hex = $7,
					updated_at = CURRENT_TIMESTAMP
				WHERE id = $1
			`, item.ID, position, item.Name, item.File.OriginalFileName, item.File.StorageKey, item.File.SizeBytes, item.File.SHA256Hex)
			staleKeys = append(staleKeys, current[item.ID])
		}
		if err != nil {
			return Portfolio{}, nil, mapError(err)
		}
	}

	if _, err := tx.Exec(ctx, `
		UPDATE portfolios
		SET academic_year = $2, school_name = $3, program_name = $4, visibility = $5,
			review_status = 'draft', rejection_reason = NULL, reviewed_by = NULL, reviewed_at = NULL,
			updated_at = CURRENT_TIMESTAMP
		WHERE id = $1
	`, portfolioID, data.AcademicYear, data.SchoolName, data.ProgramName, data.Visibility); err != nil {
		return Portfolio{}, nil, mapError(err)
	}
	if fromStatus != StatusDraft {
		if err := insertEvent(ctx, tx, portfolioID, accountID, "edited", fromStatus, StatusDraft, ""); err != nil {
			return Portfolio{}, nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Portfolio{}, nil, fmt.Errorf("commit portfolio update: %w", err)
	}
	portfolio, err := r.GetMine(ctx, accountID, portfolioID)
	return portfolio, staleKeys, err
}

func insertItem(ctx context.Context, tx pgx.Tx, portfolioID uuid.UUID, position int, item ItemWrite) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO portfolio_items (id, portfolio_id, position, name, original_file_name, storage_key, mime_type, file_size_bytes, sha256_hex)
		VALUES ($1, $2, $3, $4, $5, $6, 'application/pdf', $7, $8)
	`, item.ID, portfolioID, position, item.Name, item.File.OriginalFileName, item.File.StorageKey, item.File.SizeBytes, item.File.SHA256Hex)
	return mapError(err)
}

func insertEvent(ctx context.Context, tx pgx.Tx, portfolioID, actorID uuid.UUID, action, fromStatus, toStatus, reason string) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO portfolio_review_events (portfolio_id, actor_account_id, action, from_status, to_status, reason)
		VALUES ($1, $2, $3, NULLIF($4, ''), NULLIF($5, ''), NULLIF($6, ''))
	`, portfolioID, actorID, action, fromStatus, toStatus, reason)
	if err != nil {
		return fmt.Errorf("insert portfolio review event: %w", err)
	}
	return nil
}

func (r *PostgresRepository) Submit(ctx context.Context, accountID, portfolioID uuid.UUID) (Portfolio, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Portfolio{}, fmt.Errorf("begin portfolio submit: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var visibility, status string
	err = tx.QueryRow(ctx, `SELECT visibility, review_status FROM portfolios WHERE id = $1 AND account_id = $2 FOR UPDATE`, portfolioID, accountID).Scan(&visibility, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return Portfolio{}, ErrNotFound
	}
	if err != nil {
		return Portfolio{}, mapError(err)
	}
	if visibility == VisibilityPrivate || (status != StatusDraft && status != StatusRejected) {
		return Portfolio{}, ErrInvalidState
	}
	if _, err := tx.Exec(ctx, `
		UPDATE portfolios SET review_status = 'pending_review', rejection_reason = NULL, reviewed_by = NULL, reviewed_at = NULL
		WHERE id = $1
	`, portfolioID); err != nil {
		return Portfolio{}, mapError(err)
	}
	if err := insertEvent(ctx, tx, portfolioID, accountID, "submitted", status, StatusPendingReview, ""); err != nil {
		return Portfolio{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Portfolio{}, fmt.Errorf("commit portfolio submit: %w", err)
	}
	return r.GetMine(ctx, accountID, portfolioID)
}

func (r *PostgresRepository) Delete(ctx context.Context, accountID, portfolioID uuid.UUID) ([]string, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin portfolio delete: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var status string
	err = tx.QueryRow(ctx, `SELECT review_status FROM portfolios WHERE id = $1 AND account_id = $2 FOR UPDATE`, portfolioID, accountID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, mapError(err)
	}
	keys, err := collectStrings(ctx, tx, `SELECT storage_key FROM portfolio_items WHERE portfolio_id = $1`, portfolioID)
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM portfolios WHERE id = $1`, portfolioID); err != nil {
		return nil, mapError(err)
	}
	if err := insertEvent(ctx, tx, portfolioID, accountID, "deleted", status, "", ""); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit portfolio delete: %w", err)
	}
	return keys, nil
}

func (r *PostgresRepository) Browse(ctx context.Context, viewerID uuid.UUID, visibility string, terms []string, admin bool) ([]Portfolio, error) {
	if visibility != VisibilityExchange && visibility != VisibilityPublic {
		return nil, ErrInvalidQuery
	}
	args := []any{viewerID, visibility, admin}
	conditions := []string{`p.review_status = 'approved'`, `a.account_status = 'active'`, `(
        ($2 = 'public' AND p.visibility IN ('public', 'public_exchange'))
        OR ($2 = 'exchange' AND p.visibility IN ('exchange', 'public_exchange')
            AND ($3::boolean OR (portfolio_verified_cohort(p.account_id, p.academic_year)
            AND portfolio_exchange_share($1, p.academic_year))))
    )`}
	haystack := `replace(lower(p.school_name || ' ' || p.program_name || ' ' || ` + authorNameExpression + `), '臺', '台')`
	for _, term := range terms {
		args = append(args, term)
		conditions = append(conditions, fmt.Sprintf(`strpos(%s, $%d) > 0`, haystack, len(args)))
	}
	query := portfolioSelect + ` WHERE ` + strings.Join(conditions, " AND ") +
		fmt.Sprintf(` ORDER BY p.updated_at DESC, p.id LIMIT %d`, MaxBrowseResults)
	return listPortfolios(ctx, r.pool, query, args...)
}

func (r *PostgresRepository) PublicAccount(ctx context.Context, username string) (PublicAccount, error) {
	var account PublicAccount
	err := r.pool.QueryRow(ctx, `
		SELECT a.id, COALESCE(p.profile_visibility, 'public'), COALESCE(p.show_portfolio, TRUE)
		FROM accounts a LEFT JOIN account_profiles p ON p.account_id = a.id
		WHERE lower(a.username) = lower($1) AND a.account_status = 'active'
	`, username).Scan(&account.ID, &account.Visibility, &account.ShowPortfolio)
	if errors.Is(err, pgx.ErrNoRows) {
		return PublicAccount{}, ErrNotFound
	}
	return account, err
}

func (r *PostgresRepository) ListUserPublic(ctx context.Context, viewerID, ownerID uuid.UUID) ([]Portfolio, error) {
	return listPortfolios(ctx, r.pool, portfolioSelect+`
		WHERE p.account_id = $2 AND p.review_status = 'approved' AND p.visibility IN ('public', 'public_exchange') AND a.account_status = 'active'
		ORDER BY p.updated_at DESC, p.id
	`, viewerID, ownerID)
}

func (r *PostgresRepository) GetAccess(ctx context.Context, portfolioID uuid.UUID) (Access, error) {
	access := Access{PortfolioID: portfolioID}
	err := r.pool.QueryRow(ctx, `
		SELECT p.account_id, p.visibility, p.review_status, p.academic_year, a.account_status = 'active'
            AND (p.visibility <> 'exchange' OR portfolio_verified_cohort(p.account_id, p.academic_year))
		FROM portfolios p JOIN accounts a ON a.id = p.account_id
		WHERE p.id = $1
	`, portfolioID).Scan(&access.OwnerAccountID, &access.Visibility, &access.ReviewStatus, &access.AcademicYear, &access.AuthorActive)
	if errors.Is(err, pgx.ErrNoRows) {
		return Access{}, ErrNotFound
	}
	return access, err
}

// SetLike adds or removes a like and reports whether a new like row was
// inserted (false for a repeated like or an unlike).
func (r *PostgresRepository) SetLike(ctx context.Context, accountID, portfolioID uuid.UUID, liked bool) (bool, error) {
	if liked {
		tag, err := r.pool.Exec(ctx, `INSERT INTO portfolio_likes (portfolio_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, portfolioID, accountID)
		if err != nil {
			return false, mapError(err)
		}
		return tag.RowsAffected() == 1, nil
	}
	_, err := r.pool.Exec(ctx, `DELETE FROM portfolio_likes WHERE portfolio_id = $1 AND account_id = $2`, portfolioID, accountID)
	return false, mapError(err)
}

func (r *PostgresRepository) SetSaved(ctx context.Context, accountID, portfolioID uuid.UUID, saved bool) error {
	var err error
	if saved {
		_, err = r.pool.Exec(ctx, `INSERT INTO saved_portfolios (account_id, portfolio_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, accountID, portfolioID)
	} else {
		_, err = r.pool.Exec(ctx, `DELETE FROM saved_portfolios WHERE account_id = $1 AND portfolio_id = $2`, accountID, portfolioID)
	}
	return mapError(err)
}

// ListSaved returns bookmarks that are still visible to the viewer; the
// predicate mirrors CanView.
func (r *PostgresRepository) ListSaved(ctx context.Context, viewerID uuid.UUID, exchangeEligible, admin bool) ([]Portfolio, error) {
	return listPortfolios(ctx, r.pool, portfolioSelect+`
		JOIN saved_portfolios sp ON sp.portfolio_id = p.id AND sp.account_id = $1
		WHERE $3::boolean OR p.account_id = $1 OR (
			p.review_status = 'approved' AND a.account_status = 'active'
			AND (p.visibility IN ('public', 'public_exchange') OR (p.visibility = 'exchange' AND $2::boolean
                AND portfolio_verified_cohort(p.account_id, p.academic_year)
                AND portfolio_exchange_share($1, p.academic_year)))
		)
		ORDER BY sp.created_at DESC, p.id
	`, viewerID, exchangeEligible, admin)
}

func (r *PostgresRepository) GetItemFile(ctx context.Context, itemID uuid.UUID) (ItemFile, error) {
	file := ItemFile{ItemID: itemID}
	err := r.pool.QueryRow(ctx, `
		SELECT i.portfolio_id, i.storage_key, p.account_id, p.visibility, p.review_status, p.academic_year, a.account_status = 'active'
            AND (p.visibility <> 'exchange' OR portfolio_verified_cohort(p.account_id, p.academic_year))
		FROM portfolio_items i
		JOIN portfolios p ON p.id = i.portfolio_id
		JOIN accounts a ON a.id = p.account_id
		WHERE i.id = $1
	`, itemID).Scan(&file.PortfolioID, &file.StorageKey, &file.Access.OwnerAccountID, &file.Access.Visibility, &file.Access.ReviewStatus, &file.Access.AcademicYear, &file.Access.AuthorActive)
	if errors.Is(err, pgx.ErrNoRows) {
		return ItemFile{}, ErrNotFound
	}
	file.Access.PortfolioID = file.PortfolioID
	return file, err
}

func (r *PostgresRepository) ListAdmin(ctx context.Context, adminID uuid.UUID, query AdminQuery) ([]Portfolio, error) {
	return listPortfolios(ctx, r.pool, portfolioSelect+`
		WHERE p.review_status = $2
		ORDER BY p.updated_at DESC, p.id
		LIMIT $3 OFFSET $4
	`, adminID, query.Status, query.Limit, query.Offset)
}

func (r *PostgresRepository) Review(ctx context.Context, adminID, portfolioID uuid.UUID, approved bool, reason string) (Portfolio, error) {
	isAdmin, err := r.IsAdmin(ctx, adminID)
	if err != nil {
		return Portfolio{}, err
	}
	if !isAdmin {
		return Portfolio{}, ErrNotAdmin
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Portfolio{}, fmt.Errorf("begin portfolio review: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var status string
	err = tx.QueryRow(ctx, `SELECT review_status FROM portfolios WHERE id = $1 FOR UPDATE`, portfolioID).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return Portfolio{}, ErrNotFound
	}
	if err != nil {
		return Portfolio{}, mapError(err)
	}
	if status != StatusPendingReview {
		return Portfolio{}, ErrInvalidState
	}
	target, action := StatusRejected, "rejected"
	if approved {
		target, action, reason = StatusApproved, "approved", ""
	}
	if _, err := tx.Exec(ctx, `
		UPDATE portfolios
		SET review_status = $2, rejection_reason = NULLIF($3, ''), reviewed_by = $4, reviewed_at = CURRENT_TIMESTAMP
		WHERE id = $1
	`, portfolioID, target, reason, adminID); err != nil {
		return Portfolio{}, mapError(err)
	}
	if err := insertEvent(ctx, tx, portfolioID, adminID, action, status, target, reason); err != nil {
		return Portfolio{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Portfolio{}, fmt.Errorf("commit portfolio review: %w", err)
	}
	return getPortfolio(ctx, r.pool, portfolioSelect+` WHERE p.id = $2`, adminID, portfolioID)
}

func getPortfolio(ctx context.Context, q queryer, query string, args ...any) (Portfolio, error) {
	portfolios, err := listPortfolios(ctx, q, query, args...)
	if err != nil {
		return Portfolio{}, err
	}
	if len(portfolios) == 0 {
		return Portfolio{}, ErrNotFound
	}
	return portfolios[0], nil
}

func listPortfolios(ctx context.Context, q queryer, query string, args ...any) ([]Portfolio, error) {
	rows, err := q.Query(ctx, query, args...)
	if err != nil {
		return nil, mapError(err)
	}
	portfolios := make([]Portfolio, 0)
	index := map[uuid.UUID]int{}
	ids := make([]string, 0)
	for rows.Next() {
		var p Portfolio
		var year int16
		if err := rows.Scan(&p.ID, &p.AccountID, &year, &p.SchoolName, &p.ProgramName,
			&p.Visibility, &p.ReviewStatus, &p.RejectionReason, &p.CreatedAt, &p.UpdatedAt,
			&p.AuthorUsername, &p.AuthorName, &p.AuthorProfileSlug, &p.LikeCount, &p.Liked, &p.Saved); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan portfolio: %w", err)
		}
		p.AcademicYear = int(year)
		p.Items = make([]Item, 0)
		index[p.ID] = len(portfolios)
		ids = append(ids, p.ID.String())
		portfolios = append(portfolios, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, mapError(err)
	}
	if len(ids) == 0 {
		return portfolios, nil
	}
	itemRows, err := q.Query(ctx, `
		SELECT portfolio_id, id, name, original_file_name, file_size_bytes, updated_at
		FROM portfolio_items
		WHERE portfolio_id = ANY($1::uuid[])
		ORDER BY portfolio_id, position
	`, ids)
	if err != nil {
		return nil, mapError(err)
	}
	defer itemRows.Close()
	for itemRows.Next() {
		var portfolioID uuid.UUID
		var item Item
		if err := itemRows.Scan(&portfolioID, &item.ID, &item.Name, &item.FileName, &item.FileSizeBytes, &item.UpdatedAt); err != nil {
			return nil, fmt.Errorf("scan portfolio item: %w", err)
		}
		if position, ok := index[portfolioID]; ok {
			portfolios[position].Items = append(portfolios[position].Items, item)
		}
	}
	if err := itemRows.Err(); err != nil {
		return nil, mapError(err)
	}
	return portfolios, nil
}

func collectStrings(ctx context.Context, q queryer, query string, args ...any) ([]string, error) {
	rows, err := q.Query(ctx, query, args...)
	if err != nil {
		return nil, mapError(err)
	}
	defer rows.Close()
	values := make([]string, 0)
	for rows.Next() {
		var value string
		if err := rows.Scan(&value); err != nil {
			return nil, err
		}
		values = append(values, value)
	}
	return values, rows.Err()
}

func mapError(err error) error {
	if err == nil {
		return nil
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23503":
			return ErrNotFound
		case "23514", "23505", "22001":
			return ErrValidation
		}
	}
	return err
}
