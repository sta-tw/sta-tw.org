# 通知設定完整化、Discord 綁定驗證、瀏覽數與提及（v0.3）

日期：2026-11-29。基準：PR #15 @ `2eab01b`。延續 v0.1／v0.2。設計來源：Nathan `1c6f062`（`git show 9a30a7e:frontend/app/lib/api/notifications.ts`、`.../account/notifications/notifications-view.tsx`）。

## 使用者決議

1. Discord：綁定（含重新綁定）時加密保存原始 Discord user ID，供私訊通知；同時依 Discord 身分組自動設定應屆／歷屆身分，不必另外送驗證。舊綁定者需重新綁定（由營運方通知）。
2. 瀏覽數：頁面停留滿 3 分鐘才計一次；同一個人對同一目標只算一次。已登入依帳號，未登入依 IP；同一 IP 先匿名、後登入看到時歸給該帳號，不重複計。
3. 「下一屆特選生身分開放申請」與簡章的年度切換共用後台同一個「目前學年度」設定：管理員把年度切到新的一屆時發出，每屆一次。
4. 已收藏校系報名：時程名稱含「報名」者，於開始日當天與截止前 3 天通知。
5. 論壇 @提及：留言輸入 `@帳號` 通知對方；個人檔案可見度新增「私人」（不公開），私人帳號不能被提及，公開個人頁回 404。
6. 排程：在 notification-worker 內加每日排程。

## A. Discord 綁定、身分組驗證、私訊

- 參考（未提交的）根目錄工作：`/home/kaiyasi/Coder/STA/backend/internal/auth/discord_role_verification.go`、同目錄 `service.go` 的 `recordDiscordRoleVerification`、`postgres_store.go` 的 `ApplyDiscordRoleVerification`、`/home/kaiyasi/Coder/STA/backend/migrations/000095_discord_role_verification_checks.sql`。把這個功能移植到 PR 分支（migration 改用新編號），行為：Discord OAuth 綁定或以 Discord 登入成功後，用 bot 查 guild member 與身分組名稱，`{三位數學年度} 特選生`：等於「目前學年度」→ student（應屆），較早年度 → senior（歷屆）；寫 append-only 檢查紀錄；查詢失敗不影響登入／綁定；不覆蓋 parent／educator。「目前學年度」改讀 C 節的統一設定。
- 新表 `account_discord_links(account_id PK FK accounts CASCADE, discord_user_id_ciphertext BYTEA, discord_user_id_hash BYTEA UNIQUE, updated_at)`：每次 Discord 綁定／登入成功時 upsert；解除綁定時刪除；帳號清除工具一併刪除。
- 私訊：新表 `discord_dm_outbox`（同 email_outbox 模式：account_id、kind、dedup_key UNIQUE(account_id,dedup_key)、加密 payload、status pending/processing/sent/failed/abandoned、attempts、next_attempt_at）。notification-worker 處理：`POST /users/@me/channels {recipient_id}` → `POST /channels/{id}/messages`；403（對方關閉私訊或不在同一 guild）直接標 failed 不重試；429/5xx 退避重試，上限 5 次。Bot token 沿用 `STA_DISCORD_OAUTH_BOT_TOKEN`（未設定時同 main.go 現行 fallback）；未設定則不入列。

## B. 通知偏好與統一發送

`notification_preferences` 加 `discord_enabled BOOLEAN NOT NULL DEFAULT FALSE`。

API（取代現行格式，前端同步改）：

```json
GET/PUT /api/v1/notifications/preferences
{"data":{"channels":{"email":true,"discord":false},"kinds":{"verification_open":false,...},"discord_linked":true}}
```

- PUT body `{channels:{email,discord}, kinds:{...}}`；kinds 只接受下表白名單，未知 key → 400 `invalid_preferences`；回應補齊全部 kind（缺的用預設）。`discord_linked`（唯讀）= 有 `account_discord_links`；未綁定時 PUT `discord:true` → 400 `discord_not_linked`。

| kind | 群組 | 標籤 | 預設 |
| --- | --- | --- | --- |
| verification_open | personal | 下一屆特選生身分開放申請 | 關 |
| saved_program_schedule | personal | 已儲存的簡章校系開放／截止報名 | 關 |
| willingness | personal | 交叉查榜填寫、錄取通知 | 開 |
| support | personal | 客服回覆 | 開 |
| portfolio_views | interaction | 你的交換／公開備審達到 100、500 及 1000 次瀏覽 | 關 |
| portfolio_likes | interaction | 有人按讚你的交換／公開備審 | 關 |
| experience_views | interaction | 你的文章達到 100、500 及 1000 次瀏覽 | 關 |
| experience_reactions | interaction | 有人按讚你的文章 | 關 |
| forum_replies | interaction | 有人在你的論壇貼文留言 | 開 |
| forum_mentions | interaction | 有人在論壇提及你 | 開 |

- 統一發送函式（notifications 套件）`Notify(ctx, accountID, kind, dedupKey, title, body, link)`：kind 關閉 → 全部不發；開啟 → 站內通知（加密、SSE）＋ `email_enabled` 時寄信＋ `discord_enabled` 且已綁定時入 DM outbox。帳號安全類信件（驗證、密碼重設等）不受影響、維持現狀。`willingness`（worker）與 `support`（交易內 enqueue）改走同一套偏好判斷並加入 Discord 管道；support 若難以改成交易外呼叫，至少在交易內同時寫 DM outbox，並補 SSE。

## C. 統一「目前學年度」與 verification_open

- 沿用 `app_settings` 的 `admissions_display_latest_year`（後台簡章管理已有的切換，`internal/admissions/display_latest_year.go`、前端 `admin/admissions/display-latest-year-control.tsx`）作為全站「目前學年度」。Discord 身分組判斷讀同一個值。
- 管理員把它改成比過去任何已公告年度都大的新年度時，在同一交易外排入 `verification_open` 通知給所有 active 帳號（偏好開啟者），dedup `verification_open:<year>`；記錄已公告年度（新表或 app_settings key `verification_open_announced_year`）避免重複。內容：「{year} 學年度特選生身分開放申請」。

## D. 每日排程（notification-worker）

- 新增 ticker，每 10 分鐘檢查「今天（Asia/Taipei）是否已跑過」，以 advisory lock + 執行紀錄表保證多副本只跑一次。
- saved_program_schedule：對 `saved_programs` × `program_timeline_events`（`event_name` 含「報名」），`start_date = today` → 「{校系} {event_name} 今天開始」，`end_date = today + 3` → 「…將於 {date} 截止」。dedup `saved_program_schedule:<identifier>:<sort_order>:<open|closing>:<date>`。

## E. 瀏覽數

- `POST /api/v1/experiences/{id}/views`、`POST /api/v1/portfolios/{id}/views`：不需登入、不需 CSRF（但有 rate limit，例如每 IP 每分鐘 60 次）；目標須對觀看者可見（文章：公開已核准；備審：依 v0.1 可見規則），否則 404；作者本人不計，回 204。前端在頁面停留滿 3 分鐘（分頁可見時間）後呼叫一次。
- 表 `content_views(target_type IN ('experience','portfolio'), target_id UUID, viewer_account_id UUID NULL, viewer_ip_hash BYTEA NULL, created_at)`，IP 用 lookup HMAC key 雜湊，不存原始 IP。規則：
  - 登入：已有同帳號列 → 不計；否則有同 IP、無帳號的列 → 把該列補上帳號（不增加）；否則新增。
  - 未登入：已有任何同 IP 列 → 不計；否則新增。
  - 部分唯一索引防併發重複：`(target_type,target_id,viewer_account_id) WHERE viewer_account_id IS NOT NULL`、`(target_type,target_id,viewer_ip_hash) WHERE viewer_account_id IS NULL`。
- 新增後計數跨過 100／500／1000 → `Notify` 作者 `experience_views`／`portfolio_views`，dedup `…:<id>:<threshold>`。
- 備審只計 exchange／public 且 approved；匿名只可能看 public。

## F. 互動通知

- portfolio_likes：`SetLike` 真的新增（非重複、非本人）→ 通知擁有者，dedup `portfolio_likes:<portfolio>:<liker>`。
- experience_reactions：文章（target_type experience）新增反應且非作者本人 → 通知作者，dedup `experience_reactions:<experience>:<account>`（同一人多個 emoji 只通知一次）。
- forum_replies：`CreatePost` 成功且留言者 ≠ 主題作者 → 通知主題作者，dedup `forum_replies:<post>`。
- forum_mentions：解析貼文／主題內容中的 `@username`（`[A-Za-z0-9_.-]{3,32}`，忽略 email 與程式碼區塊可選），最多 10 人，帳號 active、`profile_visibility <> 'private'`、非本人、且未因 forum_replies 已收到同一則通知 → 通知，dedup `forum_mentions:<post>:<account>`。

## G. 個人檔案「私人」

- `account_profiles.profile_visibility` CHECK 加 `'private'`；`PUT /api/v1/profile/privacy` 接受。`private` 時所有 `/api/v1/users/{username}/…`、`/users/resolve` 對非本人回 404（本人可看）。不能被提及。

## H. 前端

1. 通知設定頁恢復 Nathan 介面（`git show 1c6f062` / `9a30a7e` 的 notifications-view 與 notifications.ts）：通知管道（Email；Discord，未綁定時停用並連到綁定處）、個人／互動兩組、恢復預設值、儲存。資料改接 B 節 API（`discord_linked` 取代前端查 identities）。
2. 文章頁與備審檢視頁：可見分頁累計 3 分鐘後送一次 views（每次載入最多一次）。
3. 隱私設定：可見度加「不公開（只有自己）」選項。
4. 帳號頁提示：已綁 Discord 但未保存 ID 的舊綁定 → 提示「請重新綁定 Discord 以啟用私訊通知與身分組驗證」（後端在 identities 列表回傳 `needs_rebind: true`）。

## 驗收

後端 build／vet／gofmt／golangci-lint v2.14.0／unit；臨時 PostgreSQL migrate 兩次＋`-tags integration ./...`，涵蓋偏好預設、各觸發、瀏覽去重（含 IP→帳號合併）、私人不可提及、每日排程只跑一次；OpenAPI 同步。前端 tsc／build／eslint／prettier＋模擬 API 截圖。部署前備份。
