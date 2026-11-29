# 交叉查榜登記流程調整（v0.2）

日期：2026-11-29。基準：PR #15 @ `3f14168`。延續 `pr15-remaining-apis-v0.1.md` B 節。

## 使用者決議

1. 選完校系後，同一流程逐一填 **准考證號碼（必填）** 與 **考生姓名（選填）**，確認後一次送出。
2. 准考證號碼一旦送出就鎖定，使用者不能自行修改。
3. 要修改時，在原頁面送出「更正申請」：新的准考證號碼（必填）、新的考生姓名（選填）、原因（必填）。由管理員在後台核准後套用，或退回並附理由。
4. 校系選錯時，使用者可直接刪除該申請，不需管理員。
5. 新增後台頁面處理更正申請，並一併列出既有「追加校系客服單」（`application_service_tickets`）。

## API 變更

通用規則同 v0.1（錯誤 envelope、登入、CSRF、管理員＋MFA、`Cache-Control: no-store`）。

### 1. 建立申請時一起送准考證（applications）

`POST /api/v1/applications` 新增 body 格式（舊的 `program_identifiers` 仍接受，保持相容）：

```json
{"items":[{"program_identifier":"116-012-001","candidate_number":"A1234567","candidate_name":"王小明"}]}
```

- `items` 1..50；`program_identifier` 不可重複；`candidate_number` 必填、依 `results.NormalizeCandidateNumber` 驗證；`candidate_name` 可省略或空字串（視為未填），有值依 `results.NormalizeCandidateName`。
- `items` 與 `program_identifiers` 不可同時出現。驗證失敗 400 `invalid_request`（准考證格式錯誤用 400 `invalid_candidate_number`，姓名錯誤 400 `invalid_candidate_name`）。
- 單一交易：建立 confirmed 申請、寫入准考證密文／lookup hash／末四碼／姓名密文，並做與 `SetCandidateNumber` 相同的「配對已發布結果＋建立 result_released 詢問」步驟；稽核紀錄不含個資。任一筆失敗整批回滾。
- 回 201 `{"data":[Application...]}`，每筆含 `candidate_number_last4`。
- 實作提示：可把 `results.PostgresRepository.SetCandidateNumber` 的 tx 內步驟抽成接收 `pgx.Tx` 的函式供兩處共用；applications handler 需要 `fieldCipher` 與 lookup key（在 `cmd/api/main.go` 傳入）。避免 import cycle（results 不得 import applications）。

### 2. 准考證鎖定（results）

`PUT /api/v1/applications/{id}/candidate-number`：若該申請已有准考證（`candidate_number_lookup_hash IS NOT NULL`）回 409 `candidate_number_locked`。尚未填過的（舊資料）仍可填一次；`candidate_name` 改為選填。

### 3. 使用者刪除申請（applications）

`DELETE /api/v1/applications/{id}`（登入＋CSRF）：只能刪自己的。若已有關聯資料（`official_results.application_id`、`application_willingness`、`willingness_inquiries`、`willingness_response_events`、`telegram_willingness_outbox`、`portfolio_projects` 任一存在）回 409 `application_in_use`；否則刪除（同交易刪除該申請的待處理更正申請），寫稽核紀錄（不含個資），回 204。不存在或非本人 404 `not_found`。

### 4. 更正申請（results）

Migration `000100_application_corrections.sql`：

```text
application_corrections(
  id UUID PK, application_id UUID FK applications ON DELETE CASCADE, account_id UUID FK accounts,
  candidate_number_ciphertext BYTEA NOT NULL, candidate_number_lookup_hash BYTEA NOT NULL,
  candidate_number_last4 TEXT NOT NULL, candidate_name_ciphertext BYTEA NULL,
  reason TEXT 1..500, status TEXT IN (pending, approved, rejected),
  review_reason TEXT NULL (≤2000), reviewed_by UUID NULL, reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ)
UNIQUE (application_id) WHERE status='pending'
```

使用者端：

- `POST /api/v1/applications/{id}/corrections`（登入＋CSRF）body `{candidate_number, candidate_name?, reason}`。申請須為本人 confirmed 且**已有**准考證（否則 409 `candidate_number_not_set`，應直接填寫）；已有 pending 409 `correction_pending`。回 201 `{"data":Correction}`。
- `GET /api/v1/applications/{id}/corrections`（登入）：本人該申請的更正申請，新到舊。

`Correction`（使用者端）：`{id, status, candidate_number_last4, candidate_name_set(bool), reason, review_reason?, created_at, reviewed_at?}`——不回傳完整准考證或姓名。

另外 `GET /api/v1/applications` 每筆加 `pending_correction: bool`（有 pending 更正申請時為 true）。

管理端（管理員＋MFA；POST 另需 CSRF）：

- `GET /api/v1/admin/applications/corrections?status=pending|approved|rejected&limit=&offset=`（預設 pending、limit 50）。每筆：`{id, status, username, academic_year, school_name, program_name, program_identifier, current_candidate_number, current_candidate_name?, requested_candidate_number, requested_candidate_name?, reason, review_reason?, created_at, reviewed_at?}`（完整值解密後回傳，僅限管理員）。回 `{"data":[...],"meta":{limit,offset,count}}`。
- `POST /api/v1/admin/applications/corrections/{id}/review` body `{approved, reason}`；退回時 reason 必填（≤2000）。只有 pending 可審，否則 409 `invalid_status`。核准時在同一交易套用新的准考證（及姓名：有提供才覆寫，未提供則保留原值）並執行與 `SetCandidateNumber` 相同的重新配對；稽核紀錄只記末四碼。回 200 `{"data":AdminCorrection}`。

既有 `GET /api/v1/admin/applications/service-tickets` 與 `POST .../{ticketID}/review` 不變，後台頁面直接使用。需確認其列表回應有足夠欄位顯示（帳號、校系、原因、建立時間）；不足時補欄位（`username`、`school_name`、`program_name`）。

## 前端

1. `account/results/add-applications-form.tsx`：勾選校系後進入第二步，每個已選校系一列：准考證號碼（必填，格式同後端）與考生姓名（選填）。全部有效才能按「確認送出」，確認對話框後以 `items` 格式送出。
2. `account/results/preference-list.tsx`：
   - 已有准考證的列：移除鉛筆修改；改為「申請更正」按鈕，展開更正表單（新的准考證號碼必填、姓名選填、原因必填），送出後顯示「更正申請審核中」狀態，不能重複送出。可顯示最近一次退回理由。
   - 尚未有准考證的列（舊資料）：保留現有填寫表單，姓名改選填。
   - 每列加刪除（垃圾桶 IconButton＋ConfirmDialog「刪除後需重新新增才能參與交叉查榜」）。409 `application_in_use` 顯示「這個校系已有放榜或意願資料，無法直接刪除，請聯絡客服。」
3. 後台新頁 `admin/applications/`（側欄加入「交叉查榜」）：兩個分頁「准考證更正」與「追加校系」，列出待處理項目，可核准或退回（退回需填理由），沿用既有後台 MFA 與版面元件。

## 驗收

後端 build／vet／gofmt／golangci-lint（v2.14.0）／unit；臨時 PostgreSQL 跑 migrate 與 `-tags integration ./...`；OpenAPI 重產並同步。前端 tsc／build／eslint／prettier，並以模擬 API 截圖檢視新流程與後台頁。之後 push、部署正式 API（含 migration 100，先備份）與特.tw 預覽。
