// Package contentviews counts deduplicated views of experience articles and
// portfolios and notifies authors when a view milestone is crossed.
package contentviews

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	TargetExperience = "experience"
	TargetPortfolio  = "portfolio"
)

// Thresholds are the view counts that trigger an author notification.
var Thresholds = []int{100, 500, 1000}

// Notifier is satisfied by *notifications.PostgresRepository.
type Notifier interface {
	Notify(ctx context.Context, accountID uuid.UUID, kind, dedupKey, title, body, link string) (bool, error)
}

// CrossedThresholds returns the milestones in (before, after].
func CrossedThresholds(before, after int) []int {
	out := make([]int, 0, 1)
	for _, threshold := range Thresholds {
		if before < threshold && after >= threshold {
			out = append(out, threshold)
		}
	}
	return out
}

// Action is what a view request does to content_views.
type Action int

const (
	ActionNone   Action = iota // already counted
	ActionClaim                // attach the account to its IP's anonymous row; no increment
	ActionInsert               // new viewer; increments the count
)

// Decide applies the dedup rules. A signed-in viewer is counted once per
// account and first claims an anonymous row from the same IP; an anonymous
// viewer is counted only if no row from that IP exists.
func Decide(signedIn, hasAccountRow, hasAnonymousIPRow, hasAnyIPRow bool) Action {
	if signedIn {
		switch {
		case hasAccountRow:
			return ActionNone
		case hasAnonymousIPRow:
			return ActionClaim
		default:
			return ActionInsert
		}
	}
	if hasAnyIPRow {
		return ActionNone
	}
	return ActionInsert
}

type Recorder struct {
	pool     *pgxpool.Pool
	notifier Notifier
	logger   *slog.Logger
}

func NewRecorder(pool *pgxpool.Pool, notifier Notifier) *Recorder {
	return &Recorder{pool: pool, notifier: notifier, logger: slog.Default()}
}

// Result reports whether this request incremented the count.
type Result struct {
	Counted bool
	Total   int
}

var ErrInvalidViewer = errors.New("view requires an account or an IP hash")

// Record counts one view. The caller has already checked that the target is
// visible to the viewer; the owner's own views are never counted.
func (r *Recorder) Record(ctx context.Context, targetType string, targetID, ownerID uuid.UUID, viewer *uuid.UUID, ipHash []byte) (Result, error) {
	if targetType != TargetExperience && targetType != TargetPortfolio {
		return Result{}, errors.New("view target type is invalid")
	}
	if viewer != nil && *viewer == ownerID {
		return Result{}, nil
	}
	if viewer == nil && len(ipHash) == 0 {
		return Result{}, ErrInvalidViewer
	}
	var accountID any
	if viewer != nil {
		accountID = *viewer
	}
	var ipValue any
	if len(ipHash) > 0 {
		ipValue = ipHash
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Result{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var hasAccountRow, hasAnonymousIPRow, hasAnyIPRow bool
	if err := tx.QueryRow(ctx, `
		SELECT
			$3::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM content_views WHERE target_type = $1 AND target_id = $2 AND viewer_account_id = $3),
			$4::bytea IS NOT NULL AND EXISTS (SELECT 1 FROM content_views WHERE target_type = $1 AND target_id = $2 AND viewer_account_id IS NULL AND viewer_ip_hash = $4),
			$4::bytea IS NOT NULL AND EXISTS (SELECT 1 FROM content_views WHERE target_type = $1 AND target_id = $2 AND viewer_ip_hash = $4)
	`, targetType, targetID, accountID, ipValue).Scan(&hasAccountRow, &hasAnonymousIPRow, &hasAnyIPRow); err != nil {
		return Result{}, err
	}
	switch Decide(viewer != nil, hasAccountRow, hasAnonymousIPRow, hasAnyIPRow) {
	case ActionNone:
		return Result{}, nil
	case ActionClaim:
		_, err := tx.Exec(ctx, `
			UPDATE content_views SET viewer_account_id = $3
			WHERE id = (
				SELECT id FROM content_views
				WHERE target_type = $1 AND target_id = $2 AND viewer_account_id IS NULL AND viewer_ip_hash = $4
				ORDER BY id LIMIT 1
				FOR UPDATE SKIP LOCKED
			)
		`, targetType, targetID, accountID, ipValue)
		if isUniqueViolation(err) {
			// A concurrent request already counted this account.
			return Result{}, nil
		}
		if err != nil {
			return Result{}, err
		}
		return Result{}, tx.Commit(ctx)
	}
	// Insert. ON CONFLICT covers both partial unique indexes, and the
	// NOT EXISTS guard keeps an anonymous view from double-counting an IP a
	// signed-in viewer already used.
	tag, err := tx.Exec(ctx, `
		INSERT INTO content_views (target_type, target_id, viewer_account_id, viewer_ip_hash)
		SELECT $1::varchar, $2::uuid, $3::uuid, $4::bytea
		WHERE $3::uuid IS NOT NULL OR NOT EXISTS (
			SELECT 1 FROM content_views WHERE target_type = $1::varchar AND target_id = $2::uuid AND viewer_ip_hash = $4::bytea
		)
		ON CONFLICT DO NOTHING
	`, targetType, targetID, accountID, ipValue)
	if err != nil {
		return Result{}, err
	}
	if tag.RowsAffected() == 0 {
		return Result{}, nil
	}
	var total int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM content_views WHERE target_type = $1 AND target_id = $2`, targetType, targetID).Scan(&total); err != nil {
		return Result{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Result{}, err
	}
	r.notifyMilestones(ctx, targetType, targetID, ownerID, total-1, total)
	return Result{Counted: true, Total: total}, nil
}

func (r *Recorder) notifyMilestones(ctx context.Context, targetType string, targetID, ownerID uuid.UUID, before, after int) {
	crossed := CrossedThresholds(before, after)
	if len(crossed) == 0 || r.notifier == nil {
		return
	}
	label, link, kind, err := r.describe(ctx, targetType, targetID)
	if err != nil {
		r.logger.WarnContext(ctx, "view milestone target lookup failed", "target_type", targetType, "error", err)
		return
	}
	for _, threshold := range crossed {
		title := label + "達到 " + strconv.Itoa(threshold) + " 次瀏覽"
		dedupKey := kind + ":" + targetID.String() + ":" + strconv.Itoa(threshold)
		if _, err := r.notifier.Notify(ctx, ownerID, kind, dedupKey, title, title+"。", link); err != nil {
			r.logger.WarnContext(ctx, "view milestone notification failed", "kind", kind, "error", err)
		}
	}
}

func (r *Recorder) describe(ctx context.Context, targetType string, targetID uuid.UUID) (label, link, kind string, err error) {
	if targetType == TargetExperience {
		var title string
		err = r.pool.QueryRow(ctx, `
			SELECT COALESCE(rv.title, '')
			FROM experiences e
			LEFT JOIN experience_revisions rv ON rv.id = e.current_public_revision_id
			WHERE e.id = $1
		`, targetID).Scan(&title)
		if err != nil {
			return "", "", "", err
		}
		return "你的文章「" + title + "」", "/article/experience/?id=" + targetID.String(), "experience_views", nil
	}
	var year int
	var school, program string
	err = r.pool.QueryRow(ctx, `SELECT academic_year, school_name, program_name FROM portfolios WHERE id = $1`, targetID).Scan(&year, &school, &program)
	if err != nil {
		return "", "", "", err
	}
	return fmt.Sprintf("你的備審（%d %s %s）", year, school, program), "/account/portfolio/", "portfolio_views", nil
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
