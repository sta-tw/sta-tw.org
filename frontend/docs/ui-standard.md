# S.T.A 前端 UI 標準

以 Nathan 依 Figma 實作的共用元件為基準：`app/globals.css` 的 tokens、`app/components/*`
（button、card、field、input、select、status、tabs、toggle-chip、checkbox、radio-group、
confirm-dialog、icon-button）、`app/account/account-page.tsx`。新頁面與改版一律照本文件。
`app/admin/admin-ui.tsx` 是後台另起的平行版本，逐步收斂到共用元件（見文末）。

## 1. 字體與字級

- **serif（`font-serif`）只用在對外展示**：首頁 hero、公開列表頁 h1（簡章搜尋、備審、討論區、
  資料回報）、Footer 品牌字、`Button size="md"` 的行銷 CTA。
- **sans（`font-sans`）用在所有「工具型」介面**：帳號頁、後台、表單、卡片、對話框、內容標題
  （文章、校系、個人頁標題）。後台不再使用 serif 標題。
- 字級對照（不要自創 `text-[..px]`）：

| 角色                            | class                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------- |
| 公開展示頁 h1                   | `font-serif text-4xl tracking-[-0.04em] sm:text-5xl`（落地頁可到 `lg:text-6xl`） |
| 內容頁 h1（文章、校系、個人頁） | `font-sans text-3xl font-medium leading-tight sm:text-4xl`                       |
| 工具頁 h1（帳號、後台）         | 用 `PageHeader`：`font-sans text-3xl font-medium tracking-[-0.02em] sm:text-4xl` |
| 區塊 h2（Card 標題）            | `font-sans text-xl font-medium sm:text-2xl`（由 `Card title` 產生）              |
| 區塊內小標 h3                   | `font-sans text-base font-medium text-ink`                                       |
| 內文                            | `text-base`；說明／次要 `text-sm text-copy-muted`                                |
| 表格、密集列表                  | `text-sm`；表頭 `text-xs font-bold text-copy-muted`（`Th`）                      |

`text-hero-subtitle` 只給 hero 使用；不要當頁面 h1（手機上會縮到 1.5rem）。

## 2. 頁首

- 帳號頁、後台頁一律用 `PageHeader`（由 `AccountPage` 抽出，見第 13 節），欄位：
  `eyebrow?`（後台麵包屑）、`title`、`description?`、`actions?`。
- 後台 eyebrow 格式固定為「管理後台／{分組}」，分組取導覽列名稱（帳號審核、內容審核、
  招生資料、使用者服務、系統設定）。不再出現「S.T.A 管理後台」「管理模組」「・」等變體。
- 頁首右側 `actions` 只放本頁主要動作（新增、匯出、重新整理）；「回到管理總覽」由導覽列負責，不放按鈕。
- 頁首與內容間距交給 `PageHeader`（`gap-6 sm:gap-8`）；不要再加 `border-b` 分隔線。

## 3. 容器（Card／面板）

- 一般群組一律 `Card`：`rounded-[var(--radius-panel)] border border-ink/10 bg-surface p-5 sm:p-7`，**不加陰影**。
- `--shadow-card` 只用在：浮層（Dialog、Popover、下拉）、可點擊卡片 hover（`ContentCard`）。
- 卡片內子區塊（唯讀欄位群、檔案列）：`rounded-[var(--radius-control)] bg-ink/[0.03] p-4`，不再套第二層邊框卡。
- 列表項目若可點進去或展開，用 `ContentCard` 或「列」樣式（第 8 節），不要每列都做成一張 Card。
- 圓角只用三個 token：`--radius-panel`（卡片、對話框）、`--radius-control`（按鈕、輸入框、子區塊）、
  `--radius-small`（tab、小按鈕、表格內元素）、`rounded-full`（pill、頭像）。禁用 `rounded-lg/xl/2xl`。

## 4. 按鈕

| 情境                                       | 用法                                           |
| ------------------------------------------ | ---------------------------------------------- |
| 頁面／表單主要動作（儲存、送出、核准）     | `<Button size="base">`（primary）              |
| 次要動作（取消、重新整理、恢復預設、檢視） | `variant="secondary"`                          |
| 不可逆刪除、停權、退回                     | `variant="danger"`，且必須包在 `ConfirmDialog` |
| 列內、表格內、卡片角落動作                 | `size="sm"`（同一列所有按鈕同尺寸）            |
| 行銷 CTA（首頁、功能介紹）                 | `size="md"`（serif）                           |
| 僅圖示                                     | `IconButton`（必有 `label`），圖示 `size-5`    |

- 不要用 `className` 改高度／字級（`h-10 px-4 text-sm` → `size="sm"`）；不要用 `<button>` 手刻 `bg-button`。
- 文字連結式動作（刪除討論串、編輯）改用 `Button variant="secondary|danger" size="sm"`，不要只有紅字。
- 一組按鈕：主要動作在右（桌機）／在上（手機 `flex-col-reverse`），間距 `gap-3`。
- 進行中文案：「儲存中…」「處理中…」，用全形刪節號 `…`。

### 顏色分工（全站一致）

- **動作＝黑／白／紅**：會「做一件事」的都用 `Button`——primary 黑底白字、secondary 白底灰框、danger 紅底。
  下載、預覽、新增至日曆、核准、送出都屬於動作，不得做成黃色或綠色按鈕。
- **選取／開啟狀態＝綠**：Tab 目前頁、導覽列目前頁、ToggleChip 開啟（有興趣、儲存文章、篩選）、列表選取列、已加入的項目，
  一律 `accent-green`／`accent-green-strong`。ToggleChip 只有綠色一種。
- **提醒＝黃**：待處理徽章、`Notice tone="warning"`、未讀通知、搜尋主視覺列、時程「目前」節點、榜單上的「你」。
  黃色不當作按鈕或選取狀態。
- 和按鈕並排的切換鈕（例如「我對此學系有興趣」）與按鈕同形狀：`rounded-[var(--radius-control)]`、`h-10`、粗體。

## 5. 狀態徽章（pill）

- 只用一個元件 `StatusBadge`（`components/status.tsx`）。tone 對應：
  `success`（已通過、已上架、啟用中、已驗證）、`pending`（待審核、審核中、未驗證）、
  `danger`（已退回、已停權、未採用）、`neutral`（其他屬性：身分別、分享方式、已結案）。
- 後台 `Badge`／`badgePillClass`／`bg-amber-100`、`bg-red-100` 一律改為 `StatusBadge`。
- 密集表格可用 `size="sm"`（`text-xs px-2.5 py-0.5`），但永遠 `whitespace-nowrap`。
- 標籤（`#面試`）用 `HashtagBadge`；可切換的篩選 pill 用 `ToggleChip`，不要拿 StatusBadge 當按鈕。

## 6. 表單

- 每個欄位用 `Field`（label `text-base font-medium`、`gap-2`、hint `text-sm text-copy-muted`、error `text-sm text-danger`）。
  一組選項用 `FieldGroup`。
- 控制項只用 `Input`／`Textarea`／`Select`／`Checkbox`／`RadioGroup`／`ToggleChipGroup`／`FileUpload`。
  後台的 `inputClass` + 原生 `<input>`／`<select>` 逐步淘汰；篩選列需要緊湊尺寸時用 `compact`（`h-10 text-sm`；不用 `size`，避免和原生 input 的 `size` 屬性衝突）。
- 必填用 `required`（自動加紅色 _），不要在 label 文字裡手打 `_`。
- 表單送出列用 `SaveBar`；欄位間距 `gap-5`，群組（Card）間 `gap-6 sm:gap-8`。
- placeholder 只當範例（「例如：國立臺灣大學」），說明文字放 `hint`。

## 7. 載入／空白／錯誤

- 用 `Resource` + `LoadingState`／`ErrorState`／`EmptyState`（`components/status.tsx`）。
- 表格內沒資料：在表格容器下方放 `EmptyState`（可加 `compact` 版，見第 13 節），不要只放一行灰字。
- 行內錯誤 `ErrorText`（`text-danger`）、成功提示 `StatusText`。不得使用 `text-red-600`、`text-green-700`。
- 頁面級例外需要 `app/error.tsx`（中文、站內風格），不能落到 Next 預設英文頁。

## 8. 列表與表格

- 列：`flex items-center justify-between gap-4 py-4`，列間 `divide-y divide-ink/10`，包在一張 Card 內。
  左側：標題 `text-base font-medium`＋次要資訊 `text-sm text-copy-muted`（以「・」分隔）；右側：StatusBadge 與 `size="sm"` 按鈕。
- 選取中的列（主從版面）：`bg-accent-yellow-light`＋`border-l-4 border-accent-yellow-deep`，全站一致。
- 表格用 `AdminTable`／`Th`／`Td`，但外框改成 Card 規則（無陰影）。手機寬度（< `md`）改為卡片式列，
  不要讓表格欄位擠壓成直排文字。

## 9. 對話框

- 確認型：`components/confirm-dialog.tsx`（AlertDialog）。後台 `admin-ui` 的 `ConfirmDialog` 併入它。
- 內容型（表單、詳情）：`AdminDialog` 可保留結構，但標題改 `font-sans text-xl font-medium`，
  按鈕列與 ConfirmDialog 相同（`Button size="base"`、`flex-col-reverse sm:flex-row sm:justify-end`）。
- 禁止 `window.confirm` / `window.alert`。

## 10. Tabs

- 頁內切換只用 `components/tabs.tsx`（綠色 pill）。後台簡章管理的底線 serif tab、條款維護的深色 pill tab 都改用它。
- 數量放在文字後：「待審核（3）」，用全形括號。

## 11. 間距、色彩、圖示

- 間距階：元素內 `gap-2`／`gap-3`；欄位間 `gap-5`；卡片間、區塊間 `gap-6 sm:gap-8`；頁面上下由 shell 決定。
- 色彩只用 tokens：`ink`、`copy-muted`、`surface`、`accent-yellow*`、`accent-green*`、`danger`、`disabled`，
  透明度用 `ink/10` 這類寫法。禁用 Tailwind 色盤（`amber-*`、`red-*`、`green-*`）與 `#hex`、`rgba()`；
  需要新顏色先加進 `globals.css`（例如 `--warning`），再用。
- 圖示只用 `lucide-react`：按鈕內 `size-4`，列首／標題旁 `size-5`，空白狀態 `size-6`；裝飾性圖示加 `aria-hidden`。

## 12. 響應式與文案

- 版面以 `flex`／`grid` + `min-w-0` 撐開；輸入框、按鈕在手機上 `w-full` 或換行，不得超出 Card。
- 篩選列：桌機一列，手機 `grid gap-3`，按鈕放最後一列。
- 長中文字串允許換行，pill／按鈕文字不得換行（`whitespace-nowrap`）。
- 文案：全形標點（，。：；？！（）「」），中英數之間空一格（「116 學年度」「2 MB」）。
  不出現英文標籤（`Update Date`→「更新日期」、`1 min`→「1 分鐘」）或後端 enum（`senior`、`admitted`）。
- 日期一律用 `lib/format.ts`：列表、卡片用 `formatNumericDate`（2026/11/28），
  詳細資訊、紀錄用 `formatDateTime`；不要各頁自寫 `toLocaleString`。
- 數字用千分位（`toLocaleString("zh-TW")`），單位放後面：「12 人」「3 件」。

## 13. 待新增／調整的共用元件（先做，再改頁面）

1. **`components/page-header.tsx`（新增）**：由 `AccountPage` 抽出，加 `eyebrow`；`AccountPage` 改用它，後台頁也用它。
2. **`components/notice.tsx`（新增）**：提示框 `tone="info" | "warning" | "danger"`，
   取代 verification、contributions、support、report-data、admin 總覽各自的 amber／red／黃色左邊框提示。
3. **`StatusBadge` 加 `size="sm"`**；`admin-ui` 的 `Badge` 改為轉呼叫 StatusBadge（tone 對應見第 5 節）後移除。
4. **`Input`／`Select` 加 `compact` 布林 prop**；`EmptyState` 加 `compact`。
5. **`admin-ui.tsx` 收斂**：`LoadingState`／`EmptyState`／`ErrorText`／`ConfirmDialog` 改為 re-export
   `components/status`、`components/confirm-dialog`；`AdminPanel`／`AdminTable` 去掉陰影；`AdminDialog` 標題改 sans。
