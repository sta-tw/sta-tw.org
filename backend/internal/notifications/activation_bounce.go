package notifications

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"regexp"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"sta-backend/internal/auth"
)

const activationEmailSubject = "[特殊選才資源網] 帳號啟用信"

var (
	postfixQueueLine  = regexp.MustCompile(`postfix/(smtpd|cleanup|smtp|error|qmgr)\[\d+\]: ([A-Fa-f0-9]+): (.*)$`)
	activationMessage = regexp.MustCompile(`^message-id=<sta-activation-([0-9a-f-]{36})@mail\.sta-tw\.org>$`)
	workerClient      = regexp.MustCompile(`^client=sta-backend-notification-worker-[0-9]+\.sta-backend_default\[172\.[0-9.]+\]$`)
	permanentBounce   = regexp.MustCompile(`^to=<([^<>]+)>, .*\bdsn=(5\.[0-9]+\.[0-9]+), status=bounced\b`)
)

type activationBounce struct {
	OutboxID  uuid.UUID
	Recipient string
	Status    string
}

func readActivationBounces(log io.Reader, accept func(activationBounce) error) error {
	type delivery struct {
		outboxID   uuid.UUID
		fromWorker bool
	}
	pending := make(map[string]delivery)
	scanner := bufio.NewScanner(log)
	scanner.Buffer(make([]byte, 4096), 1024*1024)
	for scanner.Scan() {
		fields := postfixQueueLine.FindStringSubmatch(scanner.Text())
		if fields == nil {
			continue
		}
		service, queueID, detail := fields[1], fields[2], fields[3]
		switch service {
		case "smtpd":
			if workerClient.MatchString(detail) {
				pending[queueID] = delivery{fromWorker: true}
			}
		case "cleanup":
			if tracked := pending[queueID]; tracked.fromWorker {
				if match := activationMessage.FindStringSubmatch(detail); match != nil {
					tracked.outboxID, _ = uuid.Parse(match[1])
					pending[queueID] = tracked
				} else {
					delete(pending, queueID)
				}
			}
		case "smtp", "error":
			if tracked := pending[queueID]; tracked.outboxID != uuid.Nil {
				if match := permanentBounce.FindStringSubmatch(detail); match != nil {
					if err := accept(activationBounce{OutboxID: tracked.outboxID, Recipient: match[1], Status: match[2]}); err != nil {
						return err
					}
				}
			}
		case "qmgr":
			if detail == "removed" {
				delete(pending, queueID)
			}
		}
	}
	return scanner.Err()
}

// EnqueueActivationBounceAlerts reads trusted Postfix logs. Recipient matching
// uses the original outbox address even when the account has since changed it.
func (r *PostgresRepository) EnqueueActivationBounceAlerts(ctx context.Context, log io.Reader, destination string) error {
	return readActivationBounces(log, func(bounce activationBounce) error {
		var username string
		var deliveryAddress, personalAddress, schoolAddress []byte
		key := "activation-bounce:" + bounce.OutboxID.String()
		err := r.pool.QueryRow(ctx, `
			SELECT a.username, e.recipient_ciphertext, a.email_ciphertext, a.school_email_ciphertext
			FROM email_outbox e JOIN accounts a ON a.id = e.account_id
			WHERE e.id = $1
			  AND NOT EXISTS (SELECT 1 FROM email_outbox WHERE dedup_key = $2)
		`, bounce.OutboxID, key).Scan(&username, &deliveryAddress, &personalAddress, &schoolAddress)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		address, err := r.cipher.Open(deliveryAddress)
		if err != nil {
			return err
		}
		if auth.NormalizeEmail(address) != auth.NormalizeEmail(bounce.Recipient) {
			return nil
		}
		personal, err := r.activationAlertAddress(personalAddress)
		if err != nil {
			return err
		}
		school, err := r.activationAlertAddress(schoolAddress)
		if err != nil {
			return err
		}
		body := fmt.Sprintf("帳號：%s\n個人信箱：%s\n學校信箱：%s\n退信地址：%s\nSMTP 狀態：%s\n", username, personal, school, address, bounce.Status)
		return r.EnqueueEmailAddress(ctx, destination, key, "[特殊選才資源網] 帳號啟用信退信通知", body)
	})
}

func (r *PostgresRepository) activationAlertAddress(ciphertext []byte) (string, error) {
	if len(ciphertext) == 0 {
		return "未填寫", nil
	}
	return r.cipher.Open(ciphertext)
}
