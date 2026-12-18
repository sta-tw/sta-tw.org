//go:build integration

package content

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"sta-backend/internal/auth"
	"sta-backend/internal/contentviews"
	"sta-backend/internal/dbtest"
	"sta-backend/internal/notifications"
)

func newInteractionNotifier(t *testing.T, pool *pgxpool.Pool) *notifications.PostgresRepository {
	t.Helper()
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	repo, err := notifications.NewPostgresRepository(pool, cipher)
	if err != nil {
		t.Fatal(err)
	}
	return repo
}

func notificationKeys(t *testing.T, pool *pgxpool.Pool, accountID uuid.UUID) []string {
	t.Helper()
	rows, err := pool.Query(context.Background(), `SELECT dedup_key FROM notifications WHERE account_id = $1 ORDER BY dedup_key`, accountID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	keys := make([]string, 0)
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			t.Fatal(err)
		}
		keys = append(keys, key)
	}
	return keys
}

func TestForumReplyAndMentionNotifications(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	notifier := newInteractionNotifier(t, pool)
	handler := &Handler{repository: repo, notifier: notifier}

	threadAuthor := dbtest.InsertAccount(t, ctx, pool, "thread_author")
	replier := dbtest.InsertAccount(t, ctx, pool, "replier")
	mentioned := dbtest.InsertAccount(t, ctx, pool, "mentioned.one")
	private := dbtest.InsertAccount(t, ctx, pool, "private_user")
	if _, err := pool.Exec(ctx, `INSERT INTO account_profiles (account_id, profile_visibility) VALUES ($1, 'private')`, private); err != nil {
		t.Fatal(err)
	}
	var spaceID uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM forum_spaces WHERE space_type = 'global' LIMIT 1`).Scan(&spaceID); err != nil {
		t.Fatal(err)
	}
	thread, first, err := repo.CreateThread(ctx, threadAuthor, spaceID, "主題", "hello @Mentioned.One")
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/", nil)
	handler.notifyForumPost(request, auth.Account{ID: threadAuthor, Username: "thread_author"}, thread.ID, first.ID, thread.Title+"\n"+first.Body, first.Body, false)

	body := "@thread_author @mentioned.one @private_user @replier @nobody_here thanks"
	post, err := repo.CreatePost(ctx, replier, thread.ID, body, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	handler.notifyForumPost(request, auth.Account{ID: replier, Username: "replier"}, thread.ID, post.ID, post.Body, post.Body, true)

	if got := notificationKeys(t, pool, threadAuthor); len(got) != 1 || got[0] != "forum_replies:"+post.ID.String() {
		t.Fatalf("thread author keys = %v (reply only, no duplicate mention)", got)
	}
	want := []string{
		"forum_mentions:" + first.ID.String() + ":" + mentioned.String(),
		"forum_mentions:" + post.ID.String() + ":" + mentioned.String(),
	}
	if got := notificationKeys(t, pool, mentioned); len(got) != 2 || got[0] > got[1] || (got[0] != want[0] && got[0] != want[1]) {
		t.Fatalf("mentioned keys = %v, want %v", got, want)
	}
	if got := notificationKeys(t, pool, private); len(got) != 0 {
		t.Fatalf("private account was mentioned: %v", got)
	}
	if got := notificationKeys(t, pool, replier); len(got) != 0 {
		t.Fatalf("self mention notified: %v", got)
	}

	// With forum_replies off, the thread author still gets the mention.
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, kinds) VALUES ($1, '{"forum_replies":false}')`, threadAuthor); err != nil {
		t.Fatal(err)
	}
	post2, err := repo.CreatePost(ctx, replier, thread.ID, "again @thread_author", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	handler.notifyForumPost(request, auth.Account{ID: replier, Username: "replier"}, thread.ID, post2.ID, post2.Body, post2.Body, true)
	if got := notificationKeys(t, pool, threadAuthor); len(got) != 2 || got[0] != "forum_mentions:"+post2.ID.String()+":"+threadAuthor.String() {
		t.Fatalf("thread author keys after opting out of replies = %v", got)
	}
}

func publishedExperience(t *testing.T, pool *pgxpool.Pool, author uuid.UUID, visibility string) uuid.UUID {
	t.Helper()
	ctx := context.Background()
	var expID, revID uuid.UUID
	if err := pool.QueryRow(ctx, `INSERT INTO experiences (author_account_id, visibility) VALUES ($1, $2) RETURNING id`, author, visibility).Scan(&expID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `
		INSERT INTO experience_revisions (experience_id, version_number, title, body, review_status, reviewed_at)
		VALUES ($1, 1, '心得', 'body', 'approved', CURRENT_TIMESTAMP) RETURNING id`, expID).Scan(&revID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE experiences SET current_public_revision_id = $2 WHERE id = $1`, expID, revID); err != nil {
		t.Fatal(err)
	}
	return expID
}

func TestExperienceReactionNotifiesOncePerAccount(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	handler := &Handler{repository: repo, notifier: newInteractionNotifier(t, pool)}
	author := dbtest.InsertAccount(t, ctx, pool, "")
	reactor := dbtest.InsertAccount(t, ctx, pool, "")
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, kinds) VALUES ($1, '{"experience_reactions":true}')`, author); err != nil {
		t.Fatal(err)
	}
	expID := publishedExperience(t, pool, author, "published")
	request := httptest.NewRequest(http.MethodPut, "/", nil)
	for _, emoji := range []string{"👍", "🎉", "👍"} {
		inserted, err := repo.SetReaction(ctx, ReactionTargetExperience, expID, reactor, emoji)
		if err != nil {
			t.Fatal(err)
		}
		if inserted {
			handler.notifyExperienceReaction(request, auth.Account{ID: reactor, Username: "reactor"}, expID)
		}
	}
	if inserted, err := repo.SetReaction(ctx, ReactionTargetExperience, expID, reactor, "👍"); err != nil || inserted {
		t.Fatalf("repeat reaction inserted = %v, %v", inserted, err)
	}
	if got := notificationKeys(t, pool, author); len(got) != 1 || got[0] != "experience_reactions:"+expID.String()+":"+reactor.String() {
		t.Fatalf("author keys = %v", got)
	}
	// The author's own reaction never notifies.
	handler.notifyExperienceReaction(request, auth.Account{ID: author, Username: "author"}, expID)
	if got := notificationKeys(t, pool, author); len(got) != 1 {
		t.Fatalf("self reaction notified: %v", got)
	}
}

func TestExperienceViewEndpoint(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	store, err := auth.NewPostgresStore(pool)
	if err != nil {
		t.Fatal(err)
	}
	cipher, _ := auth.NewFieldCipher(make([]byte, 32))
	lookupKey := make([]byte, 32)
	lookupKey[0] = 7
	authService, err := auth.NewService(store, cipher, lookupKey, time.Hour, false)
	if err != nil {
		t.Fatal(err)
	}
	handler, err := NewHandler(authService, repo)
	if err != nil {
		t.Fatal(err)
	}
	handler.ConfigureViews(contentviews.NewRecorder(pool, nil))
	mux := http.NewServeMux()
	handler.RegisterRoutes(mux)

	author := dbtest.InsertAccount(t, ctx, pool, "")
	published := publishedExperience(t, pool, author, "published")
	unpublished := publishedExperience(t, pool, author, "unpublished")
	authorToken := "author-session-token-" + uuid.NewString()
	if _, err := store.CreateSession(ctx, author, auth.HashOpaqueToken(authorToken), auth.HashOpaqueToken("csrf"), time.Now().Add(time.Hour), nil, nil); err != nil {
		t.Fatal(err)
	}
	post := func(id uuid.UUID, ip, token string) int {
		request := httptest.NewRequest(http.MethodPost, "/api/v1/experiences/"+id.String()+"/views", nil)
		request.RemoteAddr = ip + ":1234"
		if token != "" {
			request.Header.Set("Authorization", "Bearer "+token)
		}
		recorder := httptest.NewRecorder()
		mux.ServeHTTP(recorder, request)
		return recorder.Code
	}
	if code := post(published, "203.0.113.5", ""); code != http.StatusNoContent {
		t.Fatalf("anonymous view = %d", code)
	}
	if code := post(published, "203.0.113.5", ""); code != http.StatusNoContent {
		t.Fatalf("repeat view = %d", code)
	}
	if code := post(unpublished, "203.0.113.5", ""); code != http.StatusNotFound {
		t.Fatalf("unpublished view = %d", code)
	}
	if code := post(published, "203.0.113.6", authorToken); code != http.StatusNoContent {
		t.Fatalf("author view = %d", code)
	}
	var rows int
	var ipHash []byte
	if err := pool.QueryRow(ctx, `SELECT count(*) OVER (), viewer_ip_hash FROM content_views WHERE target_id = $1 LIMIT 1`, published).Scan(&rows, &ipHash); err != nil {
		t.Fatal(err)
	}
	if rows != 1 || string(ipHash) == "203.0.113.5" || len(ipHash) != 32 {
		t.Fatalf("rows = %d, ip hash length = %d", rows, len(ipHash))
	}
	// Rate limit: 60 per IP per minute.
	limited := false
	for i := 0; i < 70; i++ {
		if post(published, "198.51.100.9", "") == http.StatusTooManyRequests {
			limited = true
			break
		}
	}
	if !limited {
		t.Fatal("view endpoint was not rate limited")
	}
}
