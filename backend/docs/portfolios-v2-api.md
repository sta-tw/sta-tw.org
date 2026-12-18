# 備審 v2 API

備審 v2（`internal/portfolios`）是「每校系一份、多個具名 PDF」的備審，可設為私人、交換、公開，或公開並參與交換，交換／公開需經管理員審核。舊版 `/api/v1/portfolio/*`（v1）保留不變。資料表見 `migrations/000099_portfolios_v2.sql`。

檔案只放在 private object storage，路徑為 `portfolios/{accountID}/{portfolioID}/{itemID}/{objectID}`；下載 API 只回傳有效 5 分鐘的 signed URL。所有 JSON 回應都加上 `Cache-Control: no-store`。錯誤格式為 `{"error":{"code","message"}}`。非 GET 的登入請求需要 CSRF（失敗 403 `csrf_required`）；未登入 401 `unauthorized`。ID 不是 UUID 時回 400 `invalid_portfolio_id`／`invalid_item_id`。

## 備審物件

```json
{
  "id": "<uuid>",
  "academic_year": 115,
  "school_name": "國立清華大學",
  "program_name": "藝術學院學士班",
  "visibility": "private | exchange | public | public_exchange",
  "review_status": "draft | pending_review | approved | rejected",
  "rejection_reason": "只在退件時出現",
  "items": [{"id": "<uuid>", "name": "自傳", "file_name": "cv.pdf", "file_size_bytes": 1024, "updated_at": "..."}],
  "author_username": "alice",
  "author_name": "顯示名稱，未設定時為 username",
  "like_count": 3,
  "liked": false,
  "saved": false,
  "created_at": "...",
  "updated_at": "..."
}
```

`liked`／`saved` 依目前觀看者計算，未登入時為 `false`。

## 可見規則

作者永遠看得到自己的備審。其他人只看得到 `review_status='approved'`、作者帳號為 `active` 的備審，且：

- `public`／`public_exchange`：所有人。後者也可列入同屆交換。
- `exchange`：觀看者為已驗證特選生（`identity_status` 為 `student`／`senior`），且觀看者和作者的已驗證學年度都須符合備審學年度，觀看者也須有同年度已通過審核的 `exchange` 或 `public_exchange` 備審。
- `private`：只有作者。

## 我的備審

```http
GET /api/v1/me/portfolios
GET /api/v1/me/portfolios/{portfolioID}
```

列表依 `updated_at` 新到舊；不是自己的備審回 404 `not_found`。

## 新增與編輯

```http
POST /api/v1/portfolios              → 201 {"data": Portfolio}
PUT  /api/v1/portfolios/{portfolioID} → 200 {"data": Portfolio}
Content-Type: multipart/form-data

payload={"academic_year":115,"school_name":"…","program_name":"…","visibility":"exchange","items":[{"id":"<既有項目>","name":"自傳"},{"name":"讀書計畫"}]}
file:1=<讀書計畫.pdf>
```

- `file:{index}` 對應 `items` 陣列索引；新項目必須附檔，既有項目附檔代表替換檔案。編輯時未列出的舊項目會被刪除，順序依 `items`。
- 任何儲存都會把審核狀態重設為 `draft` 並清除退件原因。
- 限制：學年度 100–999、校名／系名 1–100 字、項目 1–10 個、項目名稱 1–25 字，否則 422 `validation_failed`（缺檔、`id` 不屬於此備審、多餘欄位也是）。`payload` 不是合法 JSON 或含未知欄位回 400 `invalid_request`；不是 multipart 回 400 `invalid_multipart`。
- 只接受 PDF：副檔名 `.pdf`、part 的 Content-Type 為 `application/pdf`、檔頭為 `%PDF-`，任一不符 422 `invalid_file`；單檔超過 20 MiB（或整個請求超過 10 × 20 MiB + 1 MiB）回 413 `file_too_large`。檔案會經 ClamAV 掃描（`malware_detected`／`scan_unavailable`）。
- 選擇 `exchange` 或 `public_exchange` 但未驗證身分 → 403 `verification_required`。
- 每帳號每分鐘最多 10 次儲存請求（429 `rate_limited`）。
- 資料庫寫入失敗時會刪除本次上傳的物件；成功後盡力刪除被替換或移除項目的舊物件。

## 送審與刪除

```http
POST   /api/v1/portfolios/{portfolioID}/submit → 200 {"data": Portfolio}
DELETE /api/v1/portfolios/{portfolioID}        → 204
```

送審：私人備審或狀態不是 `draft`／`rejected` 回 409 `invalid_state`。刪除只作用於自己的備審，不存在也回 204，交易完成後盡力刪除物件儲存檔案。

## 瀏覽

```http
GET /api/v1/portfolios?visibility=public&q=臺大 資工
GET /api/v1/portfolios?visibility=exchange
```

只列已通過審核的備審，依 `updated_at` 新到舊，最多 100 筆。`q` 以空白分詞（最多 10 個詞、200 字），每個詞都需出現在校名、系名或作者名稱中（不分大小寫，「臺」視同「台」）。`visibility` 缺少或不正確回 400 `invalid_query`。

`exchange`：未登入 401 `unauthorized`、未驗證 403 `verification_required`、自己還沒有同屆通過審核的交換或公開並參與交換備審 403 `exchange_share_required`。`public` 不需登入。

```http
GET /api/v1/users/{username}/portfolios
```

該使用者已通過審核的公開備審。帳號不存在或非 `active` 回 404；個人頁設為 `members` 時需登入（401）；`show_portfolio=false` 時回空陣列。

## 按讚與收藏

```http
PUT    /api/v1/portfolios/{portfolioID}/like       → 204
DELETE /api/v1/portfolios/{portfolioID}/like       → 204
PUT    /api/v1/saved-portfolios/{portfolioID}      → 204
DELETE /api/v1/saved-portfolios/{portfolioID}      → 204
GET    /api/v1/saved-portfolios                    → 200 {"data": [Portfolio]}
```

皆需登入；寫入需 CSRF，且冪等。按讚（含取消）與收藏的目標必須對觀看者可見，否則 404 `not_found`；不可對自己的備審按讚（409 `own_portfolio`）。取消收藏不檢查可見性。收藏列表只回仍可見的備審，依收藏時間新到舊。

## 下載與預覽

```http
GET /api/v1/portfolio-items/{itemID}/download → 200 {"url":"…","expires_in":300}
GET /api/v1/portfolio-items/{itemID}/preview  → 200 application/pdf
```

作者、管理員或對觀看者可見的備審才能下載或預覽，否則 404 `not_found`。預覽直接回傳 PDF，採用 `Cache-Control: no-store`。

## 管理端

```http
GET  /api/v1/admin/portfolios?status=pending_review&limit=50&offset=0
POST /api/v1/admin/portfolios/{portfolioID}/review
Content-Type: application/json

{"approved": false, "reason": "缺少自傳"}
```

需管理員（403 `admin_required`）與 MFA（428 `admin_mfa_required`，`X-MFA-Code`）；審核另需 CSRF。列表 `status` 預設 `pending_review`，`limit` 1–100（預設 50），回 `{"data":[…],"meta":{"status","limit","offset","count"}}`，依 `updated_at` 新到舊。只有 `pending_review` 可審（否則 409 `invalid_state`）；退件必填 `reason`（≤ 2000 字，否則 422 `validation_failed`）。送審、審核、編輯重設與刪除都會寫入 append-only 的 `portfolio_review_events`。
