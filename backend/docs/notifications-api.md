# 通知設定、Discord 私訊與瀏覽數 API

規格來源：`docs/specs/pr15-notifications-v0.3.md`。

## 通知偏好

`GET /api/v1/notifications/preferences`（需登入）、`PUT /api/v1/notifications/preferences`（需登入與 CSRF）。

回應：

```json
{"data":{"channels":{"email":true,"discord":false},
         "kinds":{"verification_open":false,"saved_program_schedule":false,"willingness":true,"support":true,
                  "portfolio_views":false,"portfolio_likes":false,"experience_views":false,
                  "experience_reactions":false,"forum_replies":true,"forum_mentions":true},
         "discord_linked":true}}
```

PUT body：`{"channels":{"email":true,"discord":false},"kinds":{"forum_replies":false}}`。

- `channels.email`、`channels.discord` 必填；`kinds` 可省略或只送部分，回應一律補齊全部 kind（缺的用預設）。
- `kinds` 只接受上列十個 key，其他 key、舊格式（`email_enabled`）或缺 `channels` → `400 invalid_preferences`。
- `discord_linked` 唯讀，代表帳號已保存 Discord user ID；未綁定時送 `discord:true` → `400 discord_not_linked`。
- 帳號安全類信件（Email 驗證、帳號啟用、密碼重設、身分驗證碼）不受偏好影響。

## 統一發送

`notifications.Notify(ctx, accountID, kind, dedupKey, title, body, link)`：kind 關閉或帳號非 active → 全部不發；開啟 → 站內通知（標題、內容、連結加密，SSE `notification.created` 經 `pg_notify` 發出，交易內呼叫時於 commit 後送達）＋ `email` 開啟時寄信＋ `discord` 開啟且已綁定且伺服器有 bot token 時排入 `discord_dm_outbox`。各管道依 `(account_id, dedup_key)` 去重。站內通知列表多了選填欄位 `link`（站內相對路徑）。

| kind | dedup key |
| --- | --- |
| verification_open | `verification_open:<year>` |
| saved_program_schedule | `saved_program_schedule:<identifier>:<sort_order>:<open\|closing>:<date>` |
| willingness | `willingness:<inquiry>` |
| support | `support:<ticket>:<suffix>` |
| portfolio_views／experience_views | `portfolio_views:<id>:<100\|500\|1000>`、`experience_views:<id>:<threshold>` |
| portfolio_likes | `portfolio_likes:<portfolio>:<liker>` |
| experience_reactions | `experience_reactions:<experience>:<account>` |
| forum_replies | `forum_replies:<post>` |
| forum_mentions | `forum_mentions:<post>:<account>` |

## Discord 綁定與身分組

- Discord OAuth 綁定、以 Discord 登入與以 Discord 註冊成功時，加密保存原始 Discord user ID（`account_discord_links`）；刪除 Discord 綁定時自動刪除。
- 綁定與登入後以 bot 查 guild 成員身分組 `{三位數學年度} 特選生`：等於目前學年度 → 應屆（student），較早 → 歷屆（senior）；parent／educator 不覆蓋；結果寫入 append-only `discord_role_verification_checks`。查詢失敗不影響登入／綁定。
- `GET /api/v1/auth/identities` 每筆多 `needs_rebind`：Discord 綁定但尚未保存 user ID 時為 `true`。

## 目前學年度與 verification_open

後台 `PUT /api/v1/admin/admissions/display-latest-year` 把年度切到大於任何已公告年度時，在同一交易記錄 `verification_open_announced_year`；notification-worker 下一次排程（最多 10 分鐘）在交易外通知所有開啟該偏好的 active 帳號，完成後記錄 `verification_open_dispatched_year`。

## 每日排程

notification-worker 每 10 分鐘以 advisory lock 檢查「今天（Asia/Taipei）是否已跑過」（`notification_schedule_runs`）。`saved_program_schedule`：已收藏校系的時程名稱含「報名」者，`start_date` 為今天發「…今天開始」，`end_date` 為今天＋3 天發「…將於 {date} 截止」。

## 瀏覽數

`POST /api/v1/experiences/{experienceID}/views`、`POST /api/v1/portfolios/{portfolioID}/views`：不需登入、不需 CSRF，每 IP 每分鐘 60 次（超過 `429 rate_limited`）；成功一律 `204`。

- 文章須為公開且已核准；備審須為 approved 的 exchange／public 且觀看者依既有規則可見（匿名只看得到 public），否則 `404 not_found`。作者本人回 `204` 不計。
- 登入者依帳號只算一次，並會認領同 IP 的匿名紀錄（不重複計）；未登入者同 IP 已有任何紀錄就不計。IP 以 lookup HMAC key 雜湊保存，不存原始 IP。
- 新增後跨過 100／500／1000 次時通知作者。

## 個人檔案「私人」

`PUT /api/v1/profile/privacy` 的 `profile_visibility` 可為 `public`、`members`、`private`。`private` 時 `/api/v1/users/{username}`、`/avatar`、`/details`、`/portfolio`、`/portfolios`、`/experiences` 與 `/api/v1/users/resolve` 對非本人回 `404`，且不能被論壇 `@` 提及。
