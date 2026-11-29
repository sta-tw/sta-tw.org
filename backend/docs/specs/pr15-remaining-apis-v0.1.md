# PR #15 補齊 API：文章收藏、備審 v2、交叉查榜（v0.1）

日期：2026-11-29。基準：`feat/figma-portfolio-and-account-redesign` @ `8a5cade`。
來源設計：Nathan 的前端 mock（`9a30a7e:frontend/app/lib/api/{content,portfolio,applications}.ts`），以 `MOCK:` 標註的路徑與回傳格式為契約。

## 使用者決議

1. 備審完整照 Nathan 設計（每校系一份、多個具名 PDF、私人／交換／公開、審核、瀏覽、按讚、收藏、刪除）。舊 `/api/v1/portfolio/*`（v1）保留不動。
2. 交換備審觀看資格：**自己至少有一份「已審核通過」的交換或公開備審**，才能瀏覽、下載、按讚、收藏他人的交換備審。
3. 交叉查榜一併補志願序與匿名榜單。
4. 完成後 commit／push 到 PR #15；不部署、不動正式資料庫。

## 通用規則

- 錯誤格式 `{"error":{"code","message"}}`；成功列表 `{"data":[...]}`。JSON 解碼 `DisallowUnknownFields`。
- 需要登入：`auth.Service.Authenticate`，失敗 401 `unauthorized`。非 GET 需 `AuthorizeMutation`，失敗 403 `csrf_required`。
- 「已驗證特選生」= `identity_status IN ('student','senior')`。
- 管理端沿用既有 `IsAdmin` + `RequireAdminMFA`（428 `admin_mfa_required`）模式。
- 回應加 `Cache-Control: no-store`（使用者相關資料）。
- 新 migration：`000097_saved_experiences.sql`、`000098_application_preferences.sql`、`000099_portfolios_v2.sql`，並在 `backend/migrations/README.md` 登記。

## A. 文章收藏（accountarea 套件）

Migration 097：`saved_experiences(account_id UUID FK accounts ON DELETE CASCADE, experience_id UUID FK experiences ON DELETE CASCADE, created_at, PK(account_id, experience_id))`，索引 `(account_id, created_at DESC)`。

| 方法 | 路徑 | 行為 |
| --- | --- | --- |
| GET | `/api/v1/saved-experiences` | 登入。回傳仍為公開狀態（`visibility='published'` 且 current public revision `approved`）的收藏，依收藏時間新到舊。每筆與 `GET /api/v1/users/{u}/experiences` 單筆欄位相同（id, visibility, current_revision_id, title, body, author_type, admission_outcome, revision_number, created_at, updated_at, tags）再加 `saved_at`。 |
| GET | `/api/v1/saved-experiences/{experienceID}` | 登入。`{"data":{"saved":bool}}`。ID 非 UUID → 400 `invalid_experience_id`。 |
| PUT | `/api/v1/saved-experiences/{experienceID}` | 登入＋CSRF。冪等；只能收藏目前公開的文章，否則 404 `experience_not_found`。回 `{"data":{"saved":true}}`。 |
| DELETE | `/api/v1/saved-experiences/{experienceID}` | 登入＋CSRF。冪等，204。 |

## B. 交叉查榜（applications、results 套件）

Migration 098：`applications.preference_rank SMALLINT NULL CHECK (preference_rank BETWEEN 1 AND 200)`，並加部分唯一索引 `(account_id, preference_rank) WHERE preference_rank IS NOT NULL`。

1. `GET /api/v1/applications` 每筆加 `candidate_number_last4`（有設定才出現）與 `preference_rank`（有排序才出現）。
2. `PUT /api/v1/applications/preferences`（登入＋CSRF＋已驗證）body `{"application_ids":[uuid...]}`：完整志願序、最想要的在前。規則：不可重複、1..200 筆、每筆都必須是自己 `status='confirmed'` 且已設定准考證（`candidate_number_lookup_hash IS NOT NULL`），否則 400 `invalid_preferences`。交易內先把自己所有申請的 rank 設 NULL，再依序寫 1..n。回 204。
3. `GET /api/v1/applications/{applicationID}/result/board`（登入，申請須屬於自己且 confirmed，否則 404 `not_found`）：取該申請「目前已發布且配對到自己」的結果（同 `GetReport` 的 target），沒有則 404 `result_not_found`。回傳同校系同批次、`result_status IN ('admitted','waitlisted')`、依 `willingness_index` 排序的所有列：

```json
{"data":[{"label":"正取","result_status":"admitted","registered":true,"willingness":80,"is_me":false}]}
```

- `label`：admitted →「正取」；waitlisted →「備取 {official_rank}」。
- `registered`：該列 `application_id IS NOT NULL`。
- `willingness`：只有該列已有回覆事件（`willingness_response_events`）時才出現，值取 `academic_programs.willingness_values[willingness_index+1]`。
- `is_me`：該列 `application_id` = 本申請。
- 不得回傳准考證、姓名、遮罩姓名、帳號或任何列 ID。

## C. 備審 v2（新套件 `internal/portfolios`）

Migration 099（不改舊表）：

- `portfolios(id UUID PK, account_id FK accounts CASCADE, academic_year SMALLINT 100..999, school_name TEXT 1..100, program_name TEXT 1..100, visibility TEXT IN(private,exchange,public), review_status TEXT IN(draft,pending_review,approved,rejected), rejection_reason TEXT NULL, reviewed_by UUID NULL, reviewed_at NULL, created_at, updated_at)`；private 必須是 draft（CHECK）。
- `portfolio_items(id UUID PK, portfolio_id FK CASCADE, position SMALLINT, name TEXT 1..25, original_file_name TEXT, storage_key TEXT UNIQUE, mime_type TEXT='application/pdf', file_size_bytes BIGINT 1..20MiB, sha256_hex CHAR(64), created_at, updated_at)`，`UNIQUE(portfolio_id, position)`。
- `portfolio_likes(portfolio_id FK CASCADE, account_id FK accounts CASCADE, created_at, PK)`。
- `saved_portfolios(account_id FK accounts CASCADE, portfolio_id FK CASCADE, created_at, PK(account_id, portfolio_id))`。
- `portfolio_review_events`（append-only：portfolio_id UUID 無 FK、actor_account_id、action、from_status、to_status、reason、created_at）。

Portfolio JSON（對應前端 `Portfolio`）：

```text
id, academic_year, school_name, program_name, visibility, review_status,
rejection_reason?, items:[{id,name,file_name,file_size_bytes,updated_at}],
author_username, author_name(=COALESCE(nullif(display_name,''), username)),
like_count, liked, saved, created_at, updated_at
```

「可見」定義（給非作者）：`review_status='approved'` 且（`visibility='public'`，或 `visibility='exchange'` 且觀看者為已驗證特選生且自己擁有至少一份 approved 的 exchange/public 備審）。作者本人永遠可見自己的。公開個人頁另需遵守 `account_profiles.profile_visibility`（members → 需登入）與 `show_portfolio`。

| 方法 | 路徑 | 行為 |
| --- | --- | --- |
| GET | `/api/v1/me/portfolios` | 登入。自己的所有備審，`updated_at` 新到舊。 |
| GET | `/api/v1/me/portfolios/{id}` | 登入。非自己 → 404 `not_found`。 |
| POST | `/api/v1/portfolios` | 登入＋CSRF。multipart：`payload` 為 JSON `{academic_year, school_name, program_name, visibility, items:[{id?, name}]}`；新增或替換檔案的項目以 `file:{index}` 上傳（index 為 items 陣列索引）。201。 |
| PUT | `/api/v1/portfolios/{id}` | 同上，200。保留的項目帶 `id`；未列出的舊項目刪除。任何儲存都把 `review_status` 重設為 draft 並清除退件原因。 |
| POST | `/api/v1/portfolios/{id}/submit` | 登入＋CSRF。private → 409 `invalid_state`；只有 draft／rejected 能送審 → pending_review；其他 409 `invalid_state`。 |
| DELETE | `/api/v1/portfolios/{id}` | 登入＋CSRF。自己的才可刪，204（不存在也 204）。交易後刪除物件儲存檔案（盡力而為）。 |
| GET | `/api/v1/portfolios?visibility=exchange\|public&q=` | public 不需登入；exchange：未登入 401、未驗證 403 `verification_required`、尚未分享 403 `exchange_share_required`。只列 approved，`updated_at` 新到舊，最多 100 筆。`q` 以空白分詞，每個詞都要出現在 school_name／program_name／author_name（不分大小寫，「臺」視同「台」）。 |
| GET | `/api/v1/users/{username}/portfolios` | 該使用者 approved 且 public 的備審。 |
| PUT/DELETE | `/api/v1/portfolios/{id}/like` | 登入＋CSRF，目標須對觀看者可見（否則 404），不可對自己的按讚（409 `own_portfolio`）。冪等，204。 |
| PUT/DELETE | `/api/v1/saved-portfolios/{id}` | 登入＋CSRF，PUT 目標須可見，冪等，204。 |
| GET | `/api/v1/saved-portfolios` | 登入。只回目前仍可見的，收藏時間新到舊。 |
| GET | `/api/v1/portfolio-items/{itemID}/download` | 作者、管理員，或對觀看者可見的備審才可；否則 404 `not_found`。回 `{"url","expires_in":300}`（不包 data）。 |
| GET | `/api/v1/admin/portfolios?status=&limit=&offset=` | 管理員＋MFA。預設 status=pending_review、limit 50（1..100）。 |
| POST | `/api/v1/admin/portfolios/{id}/review` | 管理員＋MFA＋CSRF，body `{approved, reason}`；退件必填 reason（≤2000）。只有 pending_review 可審。寫入 review event。 |

驗證錯誤 422 `validation_failed`（缺檔案、名稱長度、項目數 1..10、學年度、校系名稱）；exchange 但未驗證 403 `verification_required`；非 PDF（副檔名、Content-Type 與 `%PDF-` magic 任一不符）422 `invalid_file`；單檔 > 20 MiB 413 `file_too_large`。上傳流程沿用 `storage.StageUpload`、`storage.ScanStagedUpload`、`blobStore.Put/Remove/PresignGet` 與既有 upload rate limiter 模式；資料庫交易失敗時移除本次新上傳的物件。物件路徑 `portfolios/{accountID}/{portfolioID}/{itemID}`。帳號清除工具（`cmd/account-tool/erase.go`）若有列舉備審物件，需納入 `portfolio_items.storage_key`。

## D. 前端（PR 分支）

把 `0b3f976` 移除的 Nathan UI 恢復，改用以上真實 API（不再用 mock）：收藏頁的文章與備審區、文章收藏按鈕、備審編輯器（多檔、三種公開範圍）、備審瀏覽頁、志願序排序、匿名榜單。保留 `0b3f976` 之後的真實修正（例如准考證＋考生姓名必填）。新增錯誤碼 `exchange_share_required` 顯示「需先有一份通過審核的交換或公開備審，才能瀏覽交換備審。」

## E. CI

Go 1.26.9 → 1.26.11（`.github/workflows/backend.yml`、`backend/Dockerfile`）；gofmt `internal/admissions/cached_repository.go`；修 `results` 測試替身簽章、`admin` 統計整合測試、`verification` 整合測試、Python worker 三個測試。

## 驗收

- `go build ./...`、`go vet ./...`、`gofmt -l` 無輸出；`python3 docs/openapi/generate.py` 後兩份 OpenAPI 一致。
- 前端 `pnpm exec tsc --noEmit`、`pnpm build`、變更檔 ESLint。
- push 後 PR #15 CI 結果為準。未在正式環境驗收，未部署。
