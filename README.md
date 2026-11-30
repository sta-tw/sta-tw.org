# STA

Monorepo for the STA backend and frontend.

## Structure
- `backend/`: API server and services
- `frontend/`: Next.js web app — the stable version (sta-tw.org; 特.tw 一般版 shares it)
- `dev_frontend/`: the same app, where new frontend work happens (特.tw 開發版)
- `api-docs.md`: API reference
- `HOPPSCOTCH.md`: Hoppscotch integration guide

## API Testing

### Hoppscotch (Recommended)
Import OpenAPI spec directly into [Hoppscotch](https://hoppscotch.io/):
```
https://sta-backend.sta-tw.workers.dev/openapi.json
```

Or use this quick link: [Open in Hoppscotch](https://hoppscotch.io/?import=https://sta-backend.sta-tw.workers.dev/openapi.json)

See [HOPPSCOTCH.md](./HOPPSCOTCH.md) for detailed setup guide.

### OpenAPI Spec
Access the OpenAPI 3.0 specification at:
- Production: `https://sta-backend.sta-tw.workers.dev/openapi.json`
- Local: `http://localhost:12004/openapi.json`
- Compatible with Swagger UI, Postman, Insomnia, and other API clients

## Deployment (Docker Compose)

The frontend (static Next.js export) and backend are deployed together on one
host via Caddy, which serves the static site and reverse-proxies `/api/*` to
the Go API. See [backend/deploy/README.md](backend/deploy/README.md) for the
local-dev and production quick starts.

## Frontend
See `frontend/README.md` for app-specific details.

### frontend/ 與 dev_frontend/

| 資料夾 | 用途 | 部署到 |
| --- | --- | --- |
| `dev_frontend/` | 新功能都在這裡開發 | 特.tw「開發版」：僅管理員可看，其他人看到維護頁 |
| `frontend/` | 穩定版 | sta-tw.org；特.tw「一般版」直接共用 sta-tw.org 的前端。團隊測完後才部署 |

- 特.tw 顯示哪一版由後台「管理總覽 → 預覽入口（特.tw）」切換，由 Caddy 依
  `GET /api/v1/preview-gate` 決定（見 `backend/deploy/caddy/preview-host.Caddyfile.example`）。
- 開發版測完要升級時，把 `dev_frontend/` 的變更帶進 `frontend/`（同一個 PR 或
  另開 PR），兩個資料夾的檔案結構保持一致。
- 映像檔用同一份 Dockerfile，以 `--build-arg FRONTEND_DIR=dev_frontend`
  選擇資料夾（預設 `frontend`）。

## Backend
Use `backend/.env.example` as a reference for environment variables.
