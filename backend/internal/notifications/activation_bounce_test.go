package notifications

import (
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestReadActivationBounces(t *testing.T) {
	id := uuid.MustParse("878e3e15-c70a-4321-a326-dbf164e28875")
	log := strings.NewReader(`Dec 08 mail postfix/smtpd[100]: AAA111: client=sta-backend-notification-worker-1.sta-backend_default[172.18.0.19]
Dec 08 mail postfix/cleanup[101]: AAA111: message-id=<sta-activation-` + id.String() + `@mail.sta-tw.org>
Dec 08 mail postfix/smtp[102]: AAA111: to=<school@example.test>, relay=none, dsn=4.4.4, status=deferred
Dec 08 mail postfix/smtp[102]: AAA111: to=<school@example.test>, relay=none, dsn=5.4.4, status=bounced (Host not found)
Dec 08 mail postfix/qmgr[103]: AAA111: removed
Dec 08 mail postfix/smtpd[100]: AAA111: client=external.example.test[203.0.113.21]
Dec 08 mail postfix/cleanup[101]: AAA111: message-id=<sta-activation-` + id.String() + `@mail.sta-tw.org>
Dec 08 mail postfix/smtp[102]: AAA111: to=<school@example.test>, relay=none, dsn=5.4.4, status=bounced
`)
	var got []activationBounce
	err := readActivationBounces(log, func(bounce activationBounce) error {
		got = append(got, bounce)
		return nil
	})
	want := activationBounce{OutboxID: id, Recipient: "school@example.test", Status: "5.4.4"}
	if err != nil || len(got) != 1 || got[0] != want {
		t.Fatalf("readActivationBounces() = %v, %v; want %v", got, err, want)
	}
}
