# ColleGo 校系連結人工審核資料

## 範圍

- STA 公開招生資料最新年度：116 學年度。
- 來源共 58 所學校、935 筆招生校系；ColleGo 官方目錄整理出 1,592 筆科系。
- 擷取時間：2026-10-24 11:54 UTC。
- 資料來自 STA 公開招生資料與 ColleGo 官方網站的公開搜尋目錄；未使用搜尋引擎或 Kimi API。
- ColleGo 科系網址格式：`https://collego.edu.tw/Highschool/DepartmentIntro?dept_id=XXXXXX`。前 3 碼是 ColleGo 學校代碼，後 3 碼是該校科系代碼；例如 `002001` 對應國立臺灣師範大學教育學系。

## 檔案

- [`collego-link-review.csv`](collego-link-review.csv)：935 筆 STA 招生校系與 ColleGo 候選連結。`candidate_options` 是 JSON 格式的候選清單；未匹配者的科系代碼與直接連結留白，避免誤用。
- [`collego-department-catalog.json`](collego-department-catalog.json)：1,592 筆 ColleGo 科系目錄、網址、學校查詢結果，以及擷取與比對摘要。

## 比對結果

| 狀態 | 筆數 | 說明 |
| --- | ---: | --- |
| `exact_normalized_name` | 428 | 系名經全形、臺／台、空白與標點正規化後相同；仍須人工核對組別及招生身分。 |
| `needs_manual_review` | 384 | 系名有前綴、組別差異或相似度候選；只提供建議，不代表相同科系。 |
| `ambiguous_candidates` | 12 | 找到多個候選，需人工選擇或判定無對應。 |
| `unmatched` | 111 | 沒有達到候選門檻；沒有填入科系網址。 |

935 筆都標記為上架前必須人工審核。即使系名完全相同，也不能只憑字串比對直接公開。

## 比對規則與限制

1. ColleGo 搜尋結果可能包含名稱相近的其他學校；收錄目錄與配對時再以正規化後的完整學校名稱比對，排除相近校名的結果。
2. 系名比對只產生候選。招生組別、一般生／特殊身分、學程拆分與年度差異，都可能令名稱相似的資料指向不同頁面。
3. `match_score` 是字串相似度提示，不是正確率或核准分數。
4. `source_url` 指向該校在 ColleGo 的公開搜尋頁，供人工回查。
5. 這些檔案僅供人工審核；本次沒有寫入後台資料、沒有執行資料庫匯入，也沒有公開或上架任何連結。
