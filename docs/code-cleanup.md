# 功能與程式整理紀錄

日期：2026-10-23～24（臺北時間）。基準 HEAD：`dc68ee6`；開始時已有歷年統計／自由文字修改，保留原工作樹。本次由 Sol 統整，三位 Luna 分別只讀檢查前端、後端與平台，再依互斥檔案分工。

## 本次範圍與原則

保留既有路由、畫面、權限與資料，不以檔案大小判定功能應刪除。先修確定的契約落差與失效入口，再抽出可獨立驗證的純邏輯。這是結構與一致性盤點，不是所有功能的正式環境端到端驗收。

| 問題／證據位置 | 判斷與處理 |
| --- | --- |
| `frontend/app/admin/admissions/admissions-view.tsx` 同時處理清單、上傳審核、科系編輯、歷年編輯與資料轉換，原約 4,700 行 | 先抽 `program-input.ts`，集中已儲存資料、擷取候選與新資料的輸入轉換；保留 UI 行為。後續可分拆歷年編輯及上傳審核元件。 |
| `frontend/app/report-data/records/records-view.tsx` 招生名額只讀整數；歷年表已讀 `admission_quota_display` | 已收錄資料頁應優先呈現文字，避免同一筆歷年「10+2」變回整數；數字欄保留供搜尋。 |
| `backend/docs/openapi/generate.py` 產生兩份 JSON，但前次欄位修改只更新文件副本 | 同步 `internal/httpapi/openapi.json`，避免實際 API 提供過期 schema；維持既有 generator 作為來源。 |
| 根目錄缺 `.dockerignore`；frontend Dockerfile 在 frozen install 後 `COPY frontend/ .` | 排除本機 `node_modules`、`.next`、環境檔與暫存，避免覆蓋鎖定套件及傳送不必要檔案。frontend/Caddy 均使用根目錄 context。 |
| 根 `package.json` backend scripts 指向不存在的 `backend/package.json`；backend README 指向不存在的 `cmd/telegram-bot` | 修正為 Go／Compose 入口，移除已失效的 Bot 執行說明。 |
| 根 README 仍寫 Workers API 與靜態 export；前端 README 是框架範本 | 改用現行 `/api/v1`、request-time Next.js、Caddy／Go 部署說明，新增一頁專案地圖。 |

## 資料責任決議

- 招生主資料與歷年建檔是同一年度化資料來源；後台能更新當屆，公開歷年列表依後端顯示年度規則排除當屆。不為後台另建立第二份歷年資料。
- `admission_quota_display` 用於歷年來源文字；`admission_quota` 保留原本搜尋／當年度用途。不能僅因搜尋卡仍用整數便認定錯誤並改變搜尋規則。
- `admissions` 管公開與管理資料；`ingestion` 管工作租約與候選；`brochurediscovery` 管來源搜尋與確認。這三者有前後階段關係，不能直接刪成單一流程。
- `support`、`emailinquiries`、`accountapplications`、招生回報具有不同身分、收件路由與審核狀態；共用 `/re` 的分流已集中在 `discordmail/reply_router.go`。保留各自交易與授權責任。

## 後續整理順序

### 第二批（2026-10-24）

- 公開唯讀年度契約採 `GET /api/v1/admissions/display-latest-year`，僅提供有效 `academic_year`；沿用後端設定與既有 fallback，不公開管理設定狀態。空目錄回傳 0，讀取失敗不以日曆猜測。
- 已收錄資料的年度範圍、缺值分界，以及校系頁的歷年統計與簡章清單，改以同一有效年度為準。資料列自身年度仍用於該筆資料與簡章識別；保留各頁既有缺值用詞，不改寫資料庫原值。
- 歷年後台編輯介面抽出受控元件；父頁保留唯一草稿、驗證與儲存責任。
- 新增前端年度契約腳本，涵蓋跨年、舊年度路由、0／無效值、缺值用詞及 SSR no-store／錯誤傳遞；後端補公開 handler 與隔離資料庫的跨年整合測試。
- 本文件先於最終建置與資安快照凍結；本批實際驗收與 scanId 另存專案 checkpoint。第一批下列驗收不能代替本批結果。本批尚未部署，使用者已授權與下列查詢修補一併部署。

1. **年度與缺值規則**：第二批已改用公開有效年度契約並補跨年情境。各頁「無資料／暫無資料／尚未公告」維持既有明確需求，不能批次覆寫資料庫原值。
2. **招生後台元件**：第二批抽出歷年編輯介面；上傳候選審核、簡章檔案管理仍待後續拆分，須避免多份草稿狀態。
3. **管理端授權共用化**：多個 handler 各自複製 `requireAdmin`／`requireAdminMutation`，部分 mutation 在 `requireAdmin` 已做 MFA 後再次驗證（例如 `admissions/admin_handler.go`）。必須先建立角色／CSRF／MFA grant 回歸情境，才能統一 helper，避免整理時放寬權限。
4. **API 契約覆蓋**：OpenAPI generator 有些端點仍是寬鬆 object，例如 brochure search。依實際 handler 補 schema 與 query contract，另安排前端 CI；不藉整理升級依賴。
5. **重複格式化工具**：校系名稱括號解析同時出現在 `admissions-brochures.ts` 與 `brochure-search.tsx`；可在對齊輸出後抽成單一工具，優先度低於資料一致性。

## 驗收紀錄

驗收情境：歷年自由文字經後台轉換後保留；收錄頁桌機與手機讀相同文字欄位；候選缺值與新資料預設維持原行為；OpenAPI 兩份同步；容器 context 不含本機套件與環境檔。

已通過：

- 後端既有 `go test ./...`；新增 model 測試後再跑 `go test ./internal/admissions ./internal/httpapi`，以及 `go vet ./...`。
- `node frontend/scripts/check-program-input.mjs`、前端 `tsc --noEmit`、兩個修改的 TSX 與新增 helper／腳本之 ESLint。
- `docker build -f backend/deploy/frontend/Dockerfile -t sta-frontend-cleanup-check .`：Node 20 映像完整建置成功，實際使用 lockfile 中的 Next.js 16.4.2；本機套件未覆蓋容器安裝結果。
- OpenAPI 兩份 JSON 完全一致、根 `package.json` 可解析、必要 Docker COPY 來源未被排除、`git diff --check`。

工具：Go 1.27.2、TypeScript 5.9.3、ESLint 9.39.4；宿主 Node 26.11.1，正式建置另使用 Node 20。沒有新增依賴或改動依賴版本，未重跑全專案依賴弱點稽核。補充憑證樣式檢查涵蓋 26 個修改／新增檔案（私鑰、AWS access key、GitHub／Slack token），0 個符合路徑；這是有限樣式檢查，不等同完整 secrets scanner。

Codex Security v0.1.32 最終整合差異審查已封存並讀回，scanId `652bc61c-f509-4e9e-a43c-ddf498bc7701`，snapshot digest `4189b2d011a53bcac62caef83129bbbafb94a53f86ff6f98e9dc674afca1e357`。0 個候選／已確認漏洞；原生 inventory 的 14/14 個路徑完成審查紀錄，另 11 個差異路徑由人工檢視，因此工具 coverage 為 **partial**，資安整體狀態保留 **pending**，不宣稱完整通過。掃描後本文件的驗收紀錄由主線檢視，不屬於固定快照；程式碼沒有後續修改。報告保存在 Codex Security state 的 `STA/dc68ee69c3ca425186f93b4856fb464fa567ddf0_20261023T160541Z_7qrbbxtk/report.md`。早期 12 檔快照不可代替這份整合審查。Go vet 與範圍內 ESLint 作為補充靜態檢查，不取代原生資安審查。

未執行 PostgreSQL 整合測試、正式環境資料編輯、寄信、Discord 回覆、上傳掃毒或跨年切換，不宣稱這些流程已驗收。未部署本次整理。


## 查詢放大修補（2026-10-24）

第二批差異審查發現：管理員將有效年度設為 999 時，收錄頁會為 104～999 各自建立請求，造成 896 條查詢流程。此設定需管理員權限；實際負載影響尚未量測。

修補採用既有公開清單的明確 `all_years=true` 模式，依實際資料序列分頁，保留 104 起至有效年度、已公開且有名額的資料。一般目錄仍依校系取最新年度，單校系歷年仍排除當屆，快取鍵分開。全年度載入超過既有分頁界線時明確報錯，避免顯示不完整結果。修補驗收、資安審查與實際部署證據以專案 checkpoint 為準。
