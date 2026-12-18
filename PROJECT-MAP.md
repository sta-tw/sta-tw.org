# STA 專案地圖

查證日期：2026-10-23；工作根目錄：本 repository。實際程式與設定優先於本文。

## 功能與入口

| 功能 | 前端入口 | 後端責任 |
| --- | --- | --- |
| 簡章搜尋、學系資訊、歷年統計 | `frontend/app/bochures/` | `admissions`、`schools` |
| 資料回報、已收錄資訊 | `frontend/app/report-data/` | `admissions/contribution_*` |
| 招生管理、簡章上傳與審核 | `frontend/app/admin/admissions/` | `admissions`、`ingestion`、`brochurediscovery`、`sources` |
| 帳號、驗證、申請 | `login/`、`register/`、`apply/` | `auth`、`verification`、`applications`、`accountapplications` |
| 論壇與文章 | `forum/`、`article/`、`articlemain/` | `content` |
| 信件、Discord `/re` | 管理後台及 Discord | `mailintake`、`emailinquiries`、`accountapplications`、`discordmail`、`mailroutes` |
| 客服、通知、跨平台同步 | 各功能入口 | `support`、`notifications`、`chat` |
| 查榜、意願、備審 | 依 API 串接，不能僅憑後端存在判定前端可用 | `results`、`telegramcrosscheck`、`portfolio` |

後端模組均位於 `backend/internal/`；API 組裝入口是 `backend/cmd/api/main.go`，共用 HTTP 邊界在 `httpapi`。前端 API client 在 `frontend/app/lib/api/`。資料庫結構由 `backend/migrations/` 依序維護。

## 資料流與重要邊界

- 簡章檔案 → 私有物件儲存與掃描 → `ingestion` 工作 → Python worker → 候選審核 → 招生資料審核／公開。候選資料與已公開資料是不同階段。
- 招生資料以學年度與校系識別維護；後台可編輯當屆，公開歷年表只列顯示年度以前的資料。後端維護顯示年度設定；公開頁面仍有各自推導年度的差異，待補公開設定契約後統一，見整理紀錄。
- `admission_quota` 是既有整數欄；`admission_quota_display` 保存自由文字。整理時需檢查各使用端，避免文字修改後仍顯示舊整數。
- `/re` 由 `discordmail/reply_router.go` 分流至平台建立的三種信件討論串；不可把一般客服與所有信件流程視為同一資料模型直接合併。

## 開發與驗證

- 前端正式建置版本以 `frontend/package.json`、`frontend/pnpm-lock.yaml` 與 `backend/deploy/frontend/Dockerfile` 為準；使用 Node 20、pnpm。不要混用根目錄的舊 lockfile 作前端依賴來源。
- 前端：在 `frontend/` 執行 `pnpm build`、`pnpm lint`；型別檢查 `pnpm exec tsc --noEmit`。禁止未經要求啟動開發伺服器，見 `frontend/AGENTS.md`。
- 後端：在 `backend/` 執行 `go build ./...`、`go vet ./...`、`go test ./...`。真實 PostgreSQL 整合測試另需 `STA_TEST_DATABASE_URL` 與 `-tags integration`，見 `backend/README.md`。
- OpenAPI：在 `backend/` 執行 `python3 docs/openapi/generate.py`；必須同步 `docs/openapi.json` 與實際嵌入的 `internal/httpapi/openapi.json`。
- CI 入口：`.github/workflows/backend.yml`。通過編譯不代表正式資料或畫面已驗收。

## 部署與維護

部署入口為 `backend/deploy/docker-compose.yml`，操作說明見 [部署指南](backend/deploy/README.md)。Caddy 轉送頁面到 Next.js server、`/api/*` 到 Go API；前端不是靜態匯出。正式主機與 release 紀錄存於專案外的私有 checkpoint／環境紀錄，不放憑證在此。

整理決議、問題證據與驗收狀態見 [程式整理紀錄](docs/code-cleanup.md)。
