# Deploying STA (single host, docker compose)

`docker-compose.yml` runs the whole stack on one machine: PostgreSQL, MinIO,
optionally RabbitMQ, ClamAV, MailHog (local SMTP capture), the Go API,
the Go workers, the two Python workers, a request-time Next.js frontend, and
**Caddy** as the public reverse proxy. `/api/*`, `/sitemap.xml`, and `/llms.txt`
go to `api`; page requests go to the Next.js server. This is the setup used
for both local development and the production host — see `../docs/deployment.md`
and `../docs/security.md` for the non-compose parts (secret management,
backups, monitoring).

## Quick start (development)

```sh
cd deploy
cp .env.example .env          # STA_DOMAIN=:80, no TLS
docker compose up -d --build  # HTTP extraction transport (no RabbitMQ)
```

Open `http://localhost/`.

## Production

```sh
cd deploy
cp .env.production.example .env   # fill in every blank (secrets, SMTP, STA_DOMAIN=your domain)
docker compose up -d --build
```

With `STA_DOMAIN` set to a real domain (e.g. `sta-tw.org`), Caddy automatically
requests a Let's Encrypt certificate for it (works whether the domain's DNS is
plain or Cloudflare-proxied with SSL/TLS mode set to "Full (strict)" — the
ACME HTTP-01 challenge still reaches the origin either way). Only Caddy's
ports 80/443 need to be reachable from the internet; every other service
already binds to `127.0.0.1` only.

`migrate` runs automatically as an init dependency of `api`, applying
`migrations/` (including the detached Telegram adapter, `-include-telegram`).
`api` waits for Postgres to be healthy, the MinIO bucket to exist and `migrate`
to succeed before it starts.

The public `/sitemap.xml` and `/llms.txt` endpoints are served by the API.
They include currently published admissions programs and use
`STA_PUBLIC_BASE_URL` for canonical links. Program pages are rendered by
Next.js from the current public record. Successful admin changes invalidate
the Redis catalogue and purge the Cloudflare program-page, sitemap, and
`llms.txt` prefixes before the next request renders the updated data.

Check it:

```sh
curl -fsS localhost:8080/healthz          # liveness
curl -fsS localhost:8080/readyz           # {"status":"ready","checks":{...}}
curl -fsS localhost:8080/api/v1/meta
curl -fsS localhost:8080/metrics | grep sta_http
```

## 特.tw 開發版發布

管理後台的「預覽入口（特.tw）」在維護模式時，管理員可預覽 `dev_frontend/`，其他訪客會看到維護頁。按下「發布開發版並結束維護」後，API 會把工作排入 `app_settings`；只有主機端的固定發布工作者能建置並切換正式 `frontend`。API 容器不需要 Docker socket。

正式主機須以可執行 Docker 的 `sta` 帳號安裝發布工作者，並由 cron 每分鐘檢查一次佇列：

```sh
install -d -m 0750 /home/sta/bin
install -m 0750 scripts/promote-preview-frontend.sh /home/sta/bin/promote-preview-frontend
(crontab -l 2>/dev/null | grep -Fv '/home/sta/bin/promote-preview-frontend'; printf '%s\n' '* * * * * /home/sta/bin/promote-preview-frontend >>/home/sta/preview-frontend-promotion.log 2>&1') | crontab -
```

工作者只接受資料庫中的工作 ID，不執行 API 傳入的命令或路徑。它會從正式 frontend 的 Compose 標籤讀取目前 release，建置 `dev_frontend/` 並設定 `NEXT_PUBLIC_STA_PREVIEW_MODE=false`，先啟動候選容器並等待健康檢查，再只重建 `frontend`。正式容器健康後，才會在同一個資料庫交易中完成工作並解除特.tw 維護閘門。建置或健康檢查失敗時會回復原 Compose 設定、保持維護模式，並記錄失敗狀態。若正式前端已健康但資料庫交易結果未確認，工作者會記錄錯誤並保留舊 override 備份供人工回復。成功升版會保留舊映像標籤及 Compose override 備份供回復。

`/readyz` reports a per-dependency `checks` object (database, and — when
configured — object_storage, clamav, broker) and returns 503 until all pass.
ClamAV's first signature download takes a few minutes; its `start_period` is
180s. If you are not using file scanning, set `STA_CLAMAV_ADDRESS=` and
`STA_REQUIRE_FILE_SCAN=false` and remove the `clamav` service.

`.env.example` sets `STA_SMTP_ALLOW_INSECURE=true` so the notification worker
can use MailHog's cleartext SMTP; this flag is ignored when `STA_ENV=production`
(a real TLS relay is then required). `chat-worker` and `support-worker` idle
(healthy, doing nothing) until their Discord/Telegram credentials are set.

## Profiles

| Profile | Adds | Use when |
|---|---|---|
| _(default)_ | api, chat/notification/support workers, python-worker, discovery-worker | HTTP extraction transport |
| `rabbitmq` | `rabbitmq`, `ingestion-worker`, sets `STA_RABBITMQ_URL` on the worker | you want the RabbitMQ compatibility transport; also set `STA_EXTRACTION_TRANSPORT=rabbitmq` and `STA_WORKER_OBJECT_STORAGE_*` in `.env` |
| `maintenance` | `annual-maintenance` (one-shot) | running the yearly June cleanup |

```sh
docker compose --profile rabbitmq up -d --build
```

## One-shot commands

```sh
# apply migrations manually (also runs on `up`)
docker compose run --rm migrate

# grant admin to an already-registered account (never expose this publicly)
docker compose run --rm api bootstrap-admin -username <existing-username>

# yearly cleanup for a specific 3-digit ROC academic year
docker compose --profile maintenance run --rm annual-maintenance -academic-year 114

# rebuild the Meilisearch indexes from PostgreSQL
docker compose run --rm api reindex

# validate the environment without starting the server
docker compose run --rm api api -check-config

# rotate the AES field-encryption key: add the new key to
# STA_FIELD_ENCRYPTION_KEYS, point STA_FIELD_ENCRYPTION_PRIMARY_VERSION at it,
# restart, then migrate data at rest (dry run first)
docker compose run --rm api reencrypt
docker compose run --rm api reencrypt -apply

# GDPR: export one account's data as JSON (read-only)
docker compose run --rm api account-tool -mode export -account <uuid|username> -out /tmp/export.json

# GDPR: erase one account (dry run first; add -yes to apply). Prints the
# object-storage keys you must delete separately.
docker compose run --rm api account-tool -mode erase -account <uuid|username> -reason "user request 2026-..."
docker compose run --rm api account-tool -mode erase -account <uuid|username> -reason "user request 2026-..." -yes
```

## Ports

Host bindings are overridable via `STA_COMPOSE_*` in `.env` (change them if a
port is already taken). Postfix SMTP port 25 is the public inbound mail
listener; the other listed ports bind to `127.0.0.1`:

| Service | Default host port |
|---|---|
| api | 8080 |
| postgres | 5432 |
| minio API / console | 9000 / 9001 |
| rabbitmq AMQP / management | 5672 / 15672 |
| mailhog UI | 8025 |
| Postfix SMTP (public inbound mail) | 25 |

## Images

- `Dockerfile` (repo root) builds one distroless image containing every `cmd/*`
  binary plus `migrations/`. The compose `command:` selects the process
  (`["api"]`, `["chat-worker"]`, `["migrate", …]`, …); binaries are on `PATH`.
- `worker/Dockerfile` builds the Python worker image; `command:` selects
  `worker.sta_worker.main` or `worker.sta_worker.discovery`.

## Shutdown

`api` and the Go workers handle SIGTERM and drain in-flight work within
`STA_SHUTDOWN_TIMEOUT` (compose gives them a 20s `stop_grace_period`). The
Python workers stop at their next loop boundary. `docker compose down` is clean;
add `-v` to also drop the Postgres/MinIO/RabbitMQ/ClamAV volumes.

### Google／Discord 第三方登入

在部署用 `.env` 或秘密管理服務設定 `STA_GOOGLE_CLIENT_ID`、`STA_GOOGLE_CLIENT_SECRET`、`STA_GOOGLE_REDIRECT_URL`，以及 `STA_DISCORD_CLIENT_ID`、`STA_DISCORD_CLIENT_SECRET`、`STA_DISCORD_REDIRECT_URL`。秘密值不可提交版本庫。正式環境回呼網址須與各供應者後台設定完全一致：

- Google：`https://sta-tw.org/api/v1/auth/oauth/google/callback`。登入使用 `openid`、`email`、`profile`；日曆功能另外要求 `https://www.googleapis.com/auth/calendar.events`。
- Discord：`https://sta-tw.org/api/v1/auth/oauth/discord/callback`。登入使用 `identify`、`email`；不需要 OAuth `guilds` 或 `guilds.members.read` 權限。

首次 Discord 註冊會以伺服器端 Bot 查詢伺服器 `1349295394768556053` 內的身分組 `1482421093829578753`。可透過 `STA_DISCORD_OAUTH_BOT_TOKEN` 指定已加入該伺服器且能查詢成員的 Bot；若未指定，且 `STA_DISCORD_MAIL_GUILD_ID` 為上述伺服器，則沿用 `STA_DISCORD_MAIL_BOT_TOKEN`。Bot token 與 OAuth client secret 是不同憑證。查詢錯誤或缺少 token 時註冊不會放行。Discord 身分組符合者不寄學校驗證信，但系統仍要求填寫主要與學校信箱，且不將主要信箱標記為已驗證。其餘新帳號沿用學校信箱啟用流程。上線前套用全部資料庫 migration，並以實際 Bot、Google／Discord 憑證測試兩種註冊與既有帳號綁定。
