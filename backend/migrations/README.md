# Database migrations

`000001_initial.sql` 建立 Phase 2 的核心 PostgreSQL 結構。

後續 migration：

- `000002_auth_sessions.sql`：原生 session、CSRF、Email challenge、OAuth state／PKCE。
- `000003_ingestion.sql`：RabbitMQ 工作紀錄與簡章解析候選資料隔離區。
- `000004_portfolio.sql`：單一 admin role、備審專案、檔案版本／審核狀態與 append-only 上傳事件。
- `000005_results.sql`：官方榜單、意願值、兩輪詢問與匿名化查榜資料。
- `000006_content_chat.sql`：年度／校系論壇、心得 revision／審核，以及網站 canonical 的 Discord／Telegram 閒聊同步 outbox。
- `000007_verification.sql`：學校信箱白名單、學生驗證申請、私有在校證明與長期驗證結果。
- `000008_notifications.sql`：加密站內通知與 Email outbox。
- `000009_inquiry_notifications.sql`：查榜兩輪詢問的通知狀態與重試欄位。
- `000010_brochure_files.sql`：官方簡章最新檔案的上傳／審核／上架／下架歷程。
- `000011_school_master_seed.sql`：依教育部 114 學年度廣義大專校院名錄建立 149 筆學校主檔與三位數 STA 內碼。
- `000012_result_response_indexes.sql`：補上意願回覆輪次與通知 worker 的查詢索引。
- `000013_forum_space_bootstrap.sql`：建立論壇各層級的唯一性索引，並初始化公開全域論壇。
- `000014_candidate_number_uniqueness.sql`：限制同年度／校系的已確認申請不可共用准考證 lookup hash，避免查榜結果歧義匹配。
- `000024_brochure_discovery_roster.sql`：凍結簡章探索的 149 間學校名冊，避免學校主檔臨時增減改變年度排程。
- `000015_cross_check_willingness_array.sql`：建立校系純數值意願陣列、官方錄取資料的陣列位置，以及與官方資料列關聯的意願詢問／回覆欄位。
- `000016_support_tickets.sql`：通用客服 Ticket、canonical 對話、Discord／Email durable outbox 與客服事件紀錄。
- `000017_admission_sources.sql`：官方招生來源登錄、關聯證據與管理端審核狀態。
- `000018_support_attachments.sql`：客服 Ticket 私有附件 metadata 與限制。
- `000019_support_email_inbound.sql`：簽章 Email webhook 去重與 canonical 回覆來源。
- `000020_admin_mfa.sql`：管理員 TOTP MFA 加密 seed。
- `000021_rate_limit_buckets.sql`：跨 API 副本共用的固定視窗限流 bucket。
- `000022_brochure_discovery.sql`：以完整校院母表建立 115 學年度簡章探索佇列、五種作業狀態與 append-only 事件。
- `000023_brochure_discovery_cycles.sql`：將學年度改為可建立、啟動與結束的週期，同時支援人工確認該校無簡章。
- `000025_telegram_cross_check.sql`：**可選的 Telegram adapter 擴充**，提供 Telegram 身分對應、意願詢問 durable outbox、callback 冪等鍵與回覆來源紀錄；核心交叉查榜不依賴這個 migration。
- `000026_telegram_cross_check_reconciliation.sql`：**可選的 Telegram adapter 擴充**，在榜單取代與結果更正時封鎖過期 Telegram delivery；核心交叉查榜不依賴這個 migration。
- `000017_admission_sources.sql`：官方招生來源登錄、關聯證據與管理端審核狀態。
- `000018_support_attachments.sql`：客服 Ticket 私有附件 metadata 與限制。
- `000019_support_email_inbound.sql`：簽章 Email webhook 去重與 canonical 回覆來源。
- `000020_admin_mfa.sql`：管理員 TOTP MFA 加密 seed。
- `000076_admissions_display_latest_year.sql`：初始化簡章搜尋顯示最新年度，作為公開搜尋年度上限。
- `000077_account_application_discord_threads.sql`：記錄帳號申請的 Discord 論壇討論串，供審核按鈕與 `/re` 補正回覆使用。
- `000078_admission_timeline_scope_labels.sql`：把時程適用範圍落在各校系事件資料列，並移除事件名稱中的範圍前綴。
- `000079_formal_mail_reply_template.sql`：將仍使用舊版預設內容的客服回信範本更新為正式結尾；自訂範本不變。
- `000080_brochure_extraction_prompts.sql`：保存各校簡章版型的 Workers AI 擷取補充提示詞。
- `000081_admissions_contributions.sql`：本站招生資料回報表單的收件、附件、暱稱公開同意與審核狀態。
- `000082_admissions_contribution_attachments.sql`：支援多個經安全掃描的私有回報檔案，並保留既有附件資料。
- `000083_admissions_contribution_discord_threads.sql`：保存資料回報對應的 Discord 討論串，讓管理員能用 `/re` 寄出後續信件。
- `000084_admission_quota_display.sql`：保存歷年招生人數欄位的自由文字顯示值，保留既有數字欄位供系統查詢使用。
- `000085_admissions_program_links.sql`：分開保存學校官網、系網與 ColleGo! 的候選資料及已上架資料。
- `000086_admissions_program_links_collego_seed.sql`：匯入可唯一對應的 ColleGo! 網址作為管理候選，全部維持草稿。
- `000087_admissions_program_links_unpublish.sql`：加入校系網站連結的下架狀態。
- `000088_oauth_registration_verifications.sql`：保存 Discord OAuth 註冊資格及一次性註冊流程 nonce。
- `000089_account_area.sql`：保存個人頁隱私與網址、收藏校系、通知偏好、驗證申請欄位及心得文章標籤。
- `000090_account_school_directory.sql`：建立共用大專院校／高中職名錄，並整理既有個人檔案校名。
- `000091_admissions_contribution_evidence.sql`：區分招生回報的資料檔、佐證資料、歷屆簡章與既有未分類附件。
- `000092_account_identity_roles.sql`：擴充帳號與驗證申請身分，並保存已撤銷的驗證申請狀態。
- `000093_account_identity_labels.sql`：將學校身份驗證狀態與身份類別分欄保存。
- `000094_application_candidate_name.sql`：加密保存查榜交叉比對使用的考生姓名。
- `000096_verification_current_student_high_school.sql`：讓應屆學生以高中職名錄提出文件驗證，不必先填錄取大學。
- `000097_saved_experiences.sql`：帳號收藏心得文章；文章或帳號刪除時一併移除。
- `000098_application_preferences.sql`：申請的志願序 `preference_rank`（1–200，同帳號不可重複）。
- `000099_portfolios_v2.sql`：備審 v2（每校系一份、多個具名 PDF、私人／交換／公開、審核事件、按讚與收藏）；舊 `portfolio_*` 表不變。
- `000100_application_corrections.sql`：准考證更正申請（加密保存新號碼與姓名，每個申請最多一筆待審），由管理員核准後套用。
- `000101_experience_summary_thumbnail.sql`：心得文章修訂版的摘要（最多 500 字）與縮圖來源（`body`／`upload`／`none`）；上傳縮圖記錄於 `experience_thumbnails`，只在附於已公開且核准的修訂版時對外提供。
- `000102_discord_links_role_checks.sql`：`account_discord_links`（Discord 綁定／登入時以欄位加密保存原始 Discord user ID 與 lookup hash，供私訊通知；刪除 Discord `oauth_identities` 時由 trigger 一併刪除）與 append-only 的 `discord_role_verification_checks`（依 `{學年度} 特選生` 身分組自動設定應屆／歷屆的檢查紀錄）。
- `000103_notification_channels.sql`：`notification_preferences.discord_enabled`、`notifications.link_ciphertext`（加密站內連結）、`discord_dm_outbox`（加密 payload，403 標 failed、429／5xx 退避重試最多 5 次）、`notification_schedule_runs`（每日排程依 Asia/Taipei 日期只跑一次），並以目前學年度初始化 `verification_open_announced_year`／`verification_open_dispatched_year`，部署時不會補發。
- `000104_content_views_private_profiles.sql`：`content_views`（文章／備審去重瀏覽數，登入依帳號、未登入依 IP HMAC，不存原始 IP；部分唯一索引防併發重複）與 `account_profiles.profile_visibility` 新增 `private`。

正式資料庫目前已套用 000094，000095 尚未套用；本 PR 新增 000096。Migration runner 依版本排序處理，不要求版本連號。

招生科系資料不另建管理專用表；管理端 API 直接以 transaction 維護 `academic_programs` 與 `program_exam_items`，並以 `review_status` 控制待審／公開狀態，異動寫入既有 append-only `audit_log`。

## 已鎖定的資料規則

- 校系識別碼與資料序號是 `學年度-學校編號-科系編號`，例如 `116-001-023`；資料庫另以三個欄位做關聯。
- 甲組、乙組、丙組使用不同的科系編號，獨立保存名額、考試項目與申請資料。
- 建檔時人工填寫學年度、學校編號、類組、頁碼與其他招生內容；`program_identifier` 與 `source_locator` 不接受人工輸入，由資料庫依欄位自動產生。
- 招生簡章以 `學年度-學校編號.pdf` 保存，每年度每校只保留最新版本；事件表保留歷次上傳紀錄。
- 簡章檔案 API、審核／上架／下架與事件紀錄格式見 [docs/brochure-file-api.md](../docs/brochure-file-api.md)。
- 備審資料專案、檔案版本、送審／審核、上下架與事件 API 見 [docs/portfolio-api.md](../docs/portfolio-api.md)。
- 查榜結果批次、准考證匹配、匿名化參考機率與兩輪意願詢問 API 見 [docs/results-api.md](../docs/results-api.md)。
- 定位編號由學校編號與頁碼產生；沒有頁碼時為 `NULL`，API 對外轉為 `-`。
- 未提供的日期保留為 typed `NULL`，API 對外轉為 `-`；文字欄位預設為 `-`。
- 使用者確認申請後由 `applications.status = 'confirmed'` 表示鎖定；追加申請必須建立客服單。
- 准考證號碼、Email、OAuth subject 只保存加密值或不可逆 lookup hash。
- `audit_log` 是 append-only；修改前後資料必須先由應用層移除個資與機密。
- 備審檔案上傳先是 `hidden`，送出後為 `pending_review`，審核通過為 `published`；作者可把已公開檔案改為 `unpublished` 或 `hidden`。
- 備審檔案本體只放 private object storage；資料庫保存 checksum、版本與狀態，不保存檔案內容。
- 學生證明檔、學校信箱與一次性驗證資料是年度可清除資料；`student_verifications` 只保存驗證結果與年度／學校／科系欄位。
- Email 與查榜提醒透過加密 payload 的 durable outbox；API 不直接連 SMTP。
- 招生資料回報的聯絡信箱以欄位加密保存；附件只放 private object storage，只有招生管理員通過 MFA 後可經本站 API 預覽或下載。

## 套用方式

`cmd/migrate` 預設建立 core schema，會跳過 000025／000026 這兩個 optional Telegram adapter migration；若要讓 `cmd/api` 掛載 Telegram cross-check adapter，必須在該環境設定 `STA_TELEGRAM_CROSS_CHECK_TOKEN`，並使用 `cmd/migrate -include-telegram`。若資料庫已經套用它們，仍會驗證名稱與 SHA-256 checksum。migration runner 會建立 `schema_migrations`、以 advisory lock 防止並行套用，並驗證已套用檔案的名稱與 SHA-256 checksum。正式環境禁止直接手動修改已套用的 migration。
