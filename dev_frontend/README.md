# STA 前端（開發版）

本目錄是 `frontend/` 的開發版，新功能都在這裡開發，部署到特.tw 的「開發版」（僅管理員可看）。測完後再帶進 `frontend/`，詳見根目錄 README。以下指令中的 `frontend` 請換成 `dev_frontend`。

本目錄包含 STA 的 Next.js 網站。正式環境使用 Next.js standalone server；Docker Compose 由 Caddy 將頁面請求轉送至前端服務。

## 環境需求

- Node.js 20.x（見 `package.json` 的 `engines`）。
- Corepack 與 pnpm。

## 安裝與開發

從 repository 根目錄安裝依賴並啟動開發伺服器：

```sh
corepack pnpm --dir frontend install --frozen-lockfile
corepack pnpm --dir frontend dev
```

也可使用根目錄捷徑：

```sh
npm run dev:frontend
```

開發伺服器預設位於 `http://localhost:3000`。

## 建置與檢查

```sh
corepack pnpm --dir frontend build
corepack pnpm --dir frontend lint
corepack pnpm --dir frontend format:check
```

根目錄也提供 `npm run build:frontend`、`npm run lint:frontend` 與 `npm run format:check:frontend`。前端部署方式與完整環境設定見 [backend/deploy/README.md](../backend/deploy/README.md)。
