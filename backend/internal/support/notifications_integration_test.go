//go:build integration

package support

import (
	"context"
	"testing"

	"sta-backend/internal/auth"
	"sta-backend/internal/dbtest"
)

func TestSupportNoticeFollowsNotificationPreferences(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	repo, err := NewPostgresRepository(pool, cipher, make([]byte, 32), "", "https://sta.local")
	if err != nil {
		t.Fatal(err)
	}
	repo.EnableDiscordDM(true)
	user := dbtest.InsertAccount(t, ctx, pool, "")
	if _, err := pool.Exec(ctx, `INSERT INTO account_discord_links (account_id, discord_user_id_ciphertext, discord_user_id_hash) VALUES ($1, 'c', 'h')`, user); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO notification_preferences (account_id, email_enabled, discord_enabled) VALUES ($1, FALSE, TRUE)`, user); err != nil {
		t.Fatal(err)
	}
	ticket, err := repo.CreateTicket(ctx, user, CreateTicketInput{Category: string(CategoryTechnical), Subject: "主旨", Body: "內容"})
	if err != nil {
		t.Fatal(err)
	}
	key := "support:" + ticket.Ticket.ID.String() + ":created"
	count := func(sql string) int {
		var n int
		if err := pool.QueryRow(ctx, sql, user, key).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(`SELECT count(*) FROM notifications WHERE account_id = $1 AND dedup_key = $2 AND link_ciphertext IS NOT NULL`); n != 1 {
		t.Fatalf("in-app = %d", n)
	}
	if n := count(`SELECT count(*) FROM discord_dm_outbox WHERE account_id = $1 AND dedup_key = $2`); n != 1 {
		t.Fatalf("discord = %d", n)
	}
	if n := count(`SELECT count(*) FROM email_outbox WHERE account_id = $1 AND dedup_key = $2`); n != 0 {
		t.Fatalf("email despite opt-out = %d", n)
	}
}
