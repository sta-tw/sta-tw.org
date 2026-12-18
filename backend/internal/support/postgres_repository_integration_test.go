//go:build integration

package support

import (
	"context"
	"testing"

	"sta-backend/internal/auth"
	"sta-backend/internal/dbtest"
)

func TestCreateTicketAndAdminReplyDriveOutbox(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()

	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	repo, err := NewPostgresRepository(pool, cipher, make([]byte, 32), "support@sta.local", "https://sta.local")
	if err != nil {
		t.Fatal(err)
	}

	user := dbtest.InsertAccount(t, ctx, pool, "")
	admin := dbtest.InsertAdmin(t, ctx, pool)

	ticket, err := repo.CreateTicket(ctx, user, CreateTicketInput{
		Category: string(CategoryTechnical),
		Subject:  "無法上傳備審檔案",
		Body:     "上傳時一直失敗，請協助。",
	})
	if err != nil {
		t.Fatalf("CreateTicket: %v", err)
	}
	if ticket.Ticket.Status != string(StatusWaitingStaff) {
		t.Fatalf("new ticket status = %q, want waiting_staff", ticket.Ticket.Status)
	}
	if len(ticket.Messages) != 1 {
		t.Fatalf("new ticket messages = %d, want 1", len(ticket.Messages))
	}

	if _, err := repo.AddAdminMessage(ctx, admin, ticket.Ticket.ID, "已收到，正在查。"); err != nil {
		t.Fatalf("AddAdminMessage: %v", err)
	}

	// The admin reply must be queued for Discord delivery.
	var pending int
	if err := pool.QueryRow(ctx, `
		SELECT count(*) FROM support_discord_outbox
		WHERE ticket_id = $1 AND status IN ('pending', 'failed')
	`, ticket.Ticket.ID).Scan(&pending); err != nil {
		t.Fatal(err)
	}
	if pending == 0 {
		t.Fatal("admin reply did not enqueue a Discord outbox row")
	}

	got, err := repo.GetTicket(ctx, &user, ticket.Ticket.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Messages) != 2 {
		t.Fatalf("ticket messages after admin reply = %d, want 2", len(got.Messages))
	}
}

func TestListTicketsCombinesAdminFilters(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	cipher, err := auth.NewFieldCipher(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	repo, err := NewPostgresRepository(pool, cipher, make([]byte, 32), "support@sta.local", "https://sta.local")
	if err != nil {
		t.Fatal(err)
	}

	user := dbtest.InsertAccount(t, ctx, pool, "")
	admin := dbtest.InsertAdmin(t, ctx, pool)
	emailCiphertext, err := cipher.Seal("requester@example.test")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "UPDATE accounts SET email_ciphertext = $2 WHERE id = $1", user, emailCiphertext); err != nil {
		t.Fatal(err)
	}

	for _, fixture := range []struct {
		subject, category, status string
		assigned                  bool
	}{
		{"matching", "technical", "open", true},
		{"other category", "account", "open", true},
		{"other status", "technical", "waiting_staff", true},
		{"unassigned", "technical", "open", false},
	} {
		if _, err := pool.Exec(ctx, `
			INSERT INTO support_tickets (account_id, subject, category, status, assigned_to)
			VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN $6::uuid END)
		`, user, fixture.subject, fixture.category, fixture.status, fixture.assigned, admin); err != nil {
			t.Fatal(err)
		}
	}

	tickets, err := repo.ListTickets(ctx, nil, TicketFilter{Status: "open", Category: "technical", AssignedTo: &admin}, 50, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(tickets) != 1 || tickets[0].Subject != "matching" {
		t.Fatalf("expected matching ticket, got %+v", tickets)
	}
	tickets, err = repo.ListTickets(ctx, &user, TicketFilter{Status: "open"}, 50, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(tickets) != 3 {
		t.Fatalf("expected 3 open tickets for requester, got %d", len(tickets))
	}
	for _, ticket := range tickets {
		if ticket.AssignedTo != nil {
			t.Fatal("requester list disclosed ticket assignee")
		}
	}
}
