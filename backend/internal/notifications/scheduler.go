package notifications

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// taipei is Asia/Taipei; Taiwan has no daylight saving time, so a fixed
// offset avoids depending on tzdata in the container image.
var taipei = time.FixedZone("Asia/Taipei", 8*60*60)

const (
	schedulerLockKey          = "sta_notification_scheduler"
	savedProgramScheduleJob   = "saved_program_schedule"
	verificationAnnouncedKey  = "verification_open_announced_year"
	verificationDispatchedKey = "verification_open_dispatched_year"
	savedProgramClosingWindow = 3
)

// TaipeiDate returns the Asia/Taipei calendar date of t as midnight UTC.
func TaipeiDate(t time.Time) time.Time {
	year, month, day := t.In(taipei).Date()
	return time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
}

// SavedProgramDates returns the Taipei date whose registration events open
// today and the date whose registration events close in three days.
func SavedProgramDates(now time.Time) (today, closing time.Time) {
	today = TaipeiDate(now)
	return today, today.AddDate(0, 0, savedProgramClosingWindow)
}

// Scheduler runs the notification-worker's periodic jobs. Each pass holds a
// session advisory lock so only one replica works at a time; the daily job
// additionally records its Taipei run date so it runs once a day.
type Scheduler struct {
	Pool     *pgxpool.Pool
	Notifier Notifier
	Interval time.Duration
	Now      func() time.Time
	Logger   *slog.Logger
}

func (s *Scheduler) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Scheduler) Run(ctx context.Context) error {
	if s == nil || s.Pool == nil || s.Notifier == nil {
		return errors.New("notification scheduler is not configured")
	}
	interval := s.Interval
	if interval <= 0 {
		interval = 10 * time.Minute
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		if _, err := s.RunOnce(ctx); err != nil && s.Logger != nil {
			s.Logger.Warn("notification schedule pass failed", "error", safeEmailError(err))
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}

// ScheduleResult reports what one pass did.
type ScheduleResult struct {
	Locked                 bool
	DailyRan               bool
	SavedProgramNotified   int
	VerificationYear       int
	VerificationRecipients int
}

// RunOnce performs one scheduler pass. It returns Locked=false when another
// replica holds the lock.
func (s *Scheduler) RunOnce(ctx context.Context) (ScheduleResult, error) {
	var result ScheduleResult
	conn, err := s.Pool.Acquire(ctx)
	if err != nil {
		return result, err
	}
	defer conn.Release()
	var locked bool
	if err := conn.QueryRow(ctx, `SELECT pg_try_advisory_lock(hashtext($1))`, schedulerLockKey).Scan(&locked); err != nil {
		return result, err
	}
	if !locked {
		return result, nil
	}
	result.Locked = true
	defer func() {
		_, _ = conn.Exec(context.WithoutCancel(ctx), `SELECT pg_advisory_unlock(hashtext($1))`, schedulerLockKey)
	}()

	var firstErr error
	if year, recipients, err := s.dispatchVerificationOpen(ctx); err != nil {
		firstErr = err
	} else {
		result.VerificationYear, result.VerificationRecipients = year, recipients
	}
	ran, count, err := s.runDaily(ctx, savedProgramScheduleJob, s.savedProgramSchedule)
	if err != nil && firstErr == nil {
		firstErr = err
	}
	result.DailyRan, result.SavedProgramNotified = ran, count
	return result, firstErr
}

func (s *Scheduler) runDaily(ctx context.Context, job string, fn func(context.Context, time.Time) (int, error)) (bool, int, error) {
	today := TaipeiDate(s.now())
	var done bool
	if err := s.Pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM notification_schedule_runs WHERE job_name = $1 AND run_date = $2::date)`, job, today.Format("2006-01-02")).Scan(&done); err != nil {
		return false, 0, err
	}
	if done {
		return false, 0, nil
	}
	count, err := fn(ctx, today)
	if err != nil {
		// No run record: the next pass retries, and dedup keys stop repeats.
		return false, count, err
	}
	if _, err := s.Pool.Exec(ctx, `
		INSERT INTO notification_schedule_runs (job_name, run_date, created_count)
		VALUES ($1, $2::date, $3)
		ON CONFLICT (job_name, run_date) DO NOTHING
	`, job, today.Format("2006-01-02"), count); err != nil {
		return true, count, err
	}
	return true, count, nil
}

type savedProgramEvent struct {
	accountID   uuid.UUID
	identifier  string
	schoolName  string
	programName string
	sortOrder   int
	eventName   string
	phase       string
	date        time.Time
}

// SavedProgramMessage builds the title and dedup key for one event.
func SavedProgramMessage(identifier, schoolName, programName, eventName string, sortOrder int, phase string, date time.Time) (title, dedupKey string) {
	program := strings.TrimSpace(schoolName + " " + programName)
	dateText := date.Format("2006-01-02")
	if phase == "open" {
		title = program + " " + eventName + " 今天開始"
	} else {
		title = program + " " + eventName + " 將於 " + dateText + " 截止"
	}
	dedupKey = "saved_program_schedule:" + identifier + ":" + strconv.Itoa(sortOrder) + ":" + phase + ":" + dateText
	return title, dedupKey
}

func (s *Scheduler) savedProgramSchedule(ctx context.Context, today time.Time) (int, error) {
	_, closing := SavedProgramDates(today)
	rows, err := s.Pool.Query(ctx, `
		WITH saved AS (
			SELECT s.account_id, s.academic_year, s.school_code, s.program_code,
				sc.school_name, p.admission_program_name,
				e.sort_order, e.event_name, e.start_date, e.end_date
			FROM saved_programs s
			JOIN accounts a ON a.id = s.account_id AND a.account_status = 'active'
			JOIN academic_programs p
				ON (p.academic_year, p.school_code, p.program_code) = (s.academic_year, s.school_code, s.program_code)
			JOIN schools sc ON sc.school_code = s.school_code
			JOIN program_timeline_events e
				ON (e.academic_year, e.school_code, e.program_code) = (s.academic_year, s.school_code, s.program_code)
			WHERE p.review_status = 'published' AND strpos(e.event_name, '報名') > 0
		)
		SELECT account_id, academic_year, school_code, program_code, school_name, admission_program_name,
			sort_order, event_name, 'open', start_date
		FROM saved WHERE start_date = $1::date
		UNION ALL
		SELECT account_id, academic_year, school_code, program_code, school_name, admission_program_name,
			sort_order, event_name, 'closing', end_date
		FROM saved WHERE end_date = $2::date
		ORDER BY 1, 2, 3, 4, 7, 9
	`, today.Format("2006-01-02"), closing.Format("2006-01-02"))
	if err != nil {
		return 0, err
	}
	events := make([]savedProgramEvent, 0)
	for rows.Next() {
		var event savedProgramEvent
		var year int
		var schoolCode, programCode string
		if err := rows.Scan(&event.accountID, &year, &schoolCode, &programCode, &event.schoolName, &event.programName,
			&event.sortOrder, &event.eventName, &event.phase, &event.date); err != nil {
			rows.Close()
			return 0, err
		}
		event.identifier = fmt.Sprintf("%03d-%s-%s", year, schoolCode, programCode)
		events = append(events, event)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	count := 0
	var firstErr error
	for _, event := range events {
		title, dedupKey := SavedProgramMessage(event.identifier, event.schoolName, event.programName, event.eventName, event.sortOrder, event.phase, event.date)
		delivered, err := s.Notifier.Notify(ctx, event.accountID, KindSavedProgramSchedule, dedupKey, title, title+"。", "/bochures/program/"+event.identifier+"/")
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		if delivered {
			count++
		}
	}
	return count, firstErr
}

func readYearSetting(ctx context.Context, pool *pgxpool.Pool, key string) (int, error) {
	var value string
	err := pool.QueryRow(ctx, `SELECT value FROM app_settings WHERE key = $1`, key).Scan(&value)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	year, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || year < 100 || year > 999 {
		return 0, nil
	}
	return year, nil
}

// VerificationOpenMessage is the announcement for a newly opened year.
func VerificationOpenMessage(year int) (title, body, dedupKey string) {
	title = strconv.Itoa(year) + " 學年度特選生身分開放申請"
	body = title + "，請到帳號頁的身分驗證送出申請。"
	return title, body, "verification_open:" + strconv.Itoa(year)
}

// dispatchVerificationOpen fans out the announcement recorded by the admin
// year switch, then marks the year dispatched.
func (s *Scheduler) dispatchVerificationOpen(ctx context.Context) (int, int, error) {
	announced, err := readYearSetting(ctx, s.Pool, verificationAnnouncedKey)
	if err != nil || announced == 0 {
		return 0, 0, err
	}
	dispatched, err := readYearSetting(ctx, s.Pool, verificationDispatchedKey)
	if err != nil {
		return 0, 0, err
	}
	if dispatched >= announced {
		return 0, 0, nil
	}
	defaultEnabled, _ := KindDefault(KindVerificationOpen)
	rows, err := s.Pool.Query(ctx, `
		SELECT a.id
		FROM accounts a
		LEFT JOIN notification_preferences np ON np.account_id = a.id
		WHERE a.account_status = 'active'
		  AND COALESCE(
			CASE WHEN jsonb_typeof(np.kinds -> $1) = 'boolean' THEN (np.kinds ->> $1)::boolean END,
			$2::boolean)
		ORDER BY a.id
	`, KindVerificationOpen, defaultEnabled)
	if err != nil {
		return 0, 0, err
	}
	recipients := make([]uuid.UUID, 0)
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, 0, err
		}
		recipients = append(recipients, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, 0, err
	}
	title, body, dedupKey := VerificationOpenMessage(announced)
	count := 0
	for _, id := range recipients {
		delivered, err := s.Notifier.Notify(ctx, id, KindVerificationOpen, dedupKey, title, body, "/account/verification/")
		if err != nil {
			return announced, count, err
		}
		if delivered {
			count++
		}
	}
	if _, err := s.Pool.Exec(ctx, `
		INSERT INTO app_settings (key, value) VALUES ($1, $2)
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP
	`, verificationDispatchedKey, strconv.Itoa(announced)); err != nil {
		return announced, count, err
	}
	return announced, count, nil
}
