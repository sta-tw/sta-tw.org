# Self-hosted outbound mail (Postfix + OpenDKIM)

Direct-delivery Postfix (no smarthost — it resolves MX records and delivers
straight to the recipient's mail server) with OpenDKIM signing. Port 25 is
published to the host for inbound platform mail. The API, `chat-worker`, and
`notification-worker` send outbound mail to `mail.sta-tw.org:2525`, a
container-network-only listener with STARTTLS (the hostname is a Compose alias
that matches the certificate).

The container reuses Caddy's Let's Encrypt cert for `STA_MAIL_HOSTNAME`
(mounted read-only from the shared `caddy-data` volume) instead of a
self-signed one, so STARTTLS passes normal certificate verification. Caddy
only obtains that cert because of the placeholder site block for it in the
Caddyfile.

This only works because the host's public IP has a matching PTR record for
`STA_MAIL_HOSTNAME` (`mail.sta-tw.org` by default) — Postfix uses that same
name as its HELO/EHLO identity, and mail providers check that PTR(ip) ==
HELO name before trusting the connection.

## First boot: DKIM key

On first start the container generates a 2048-bit DKIM keypair (persisted in
the `postfix-dkim` volume, so it survives rebuilds) and prints the DNS TXT
record to add:

```sh
docker compose logs postfix | grep -A5 "New DKIM key generated"
```

Add it in Cloudflare DNS as a TXT record at `mail._domainkey.mail.sta-tw.org`
(DNS only, not proxied — TXT records can't be proxied anyway).

## DNS records needed (once)

All DNS-only (grey cloud). Everything is on `mail.sta-tw.org`, not the apex,
because that's `STA_SMTP_FROM`'s domain (`noreply@mail.sta-tw.org`) and the
DKIM signing domain:

| Type | Host | Value |
|---|---|---|
| TXT | `mail.sta-tw.org` | `v=spf1 ip4:140.115.154.67 ~all` |
| TXT | `mail._domainkey.mail.sta-tw.org` | (printed on first boot, see above) |
| TXT | `_dmarc.sta-tw.org` | `v=DMARC1; p=quarantine; rua=mailto:postmaster@sta-tw.org` |

Start DMARC at `p=none` if you want to only monitor before enforcing.

## Rotating the DKIM key

Delete the `postfix-dkim` volume and restart the service — a new key is
generated and printed the same way. Update the DNS TXT record afterwards.

## Inbound: admin-managed mail categories

Port 25 also accepts mail addressed to any local part registered in the
`mail_routes` table (managed from `/admin/mail-routes` in the app, e.g.
`brochure@mail.sta-tw.org`, `account@mail.sta-tw.org`) — every other address
at this domain is rejected, this isn't a general mail sink. Acceptance is a
live `pgsql:` lookup against the app's own database (see
`pgsql-local-recipients.cf.template`/`pgsql-transport.cf.template`), so a
newly-created category works immediately with no restart. Every accepted
message is piped to the API (`POST /api/v1/internal/mail-intake`), which
creates or continues a threaded conversation posted as a Discord forum
thread in that category's channel — see `internal/mailroutes`,
`internal/emailinquiries`, `internal/discordmail`.

Port 25 adds a server-side BCC copy of mail addressed to a registered
`mail_routes` address to `zengcode0315@gmail.com`. Postfix adds it as an
envelope recipient after the sender submits the message; it is not exposed in
the sender's `mailto:` draft or added to message headers. The application uses
the separate port 2525 listener, which disables automatic address mappings, so
system notifications are not copied by this map. Human staff replies retain
their explicit SMTP BCC behavior in the application.
