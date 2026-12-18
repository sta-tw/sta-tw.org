# 校系網站連結管理 API

此功能管理學校官網、系網與 ColleGo! 連結。管理介面依學校分組，每個科系顯示一列，提供三個網址欄位；輸入後自動儲存為候選資料。候選內容不會直接改變公開頁，管理員按下「上架」後才會顯示於「關於學系」，也可以按「下架」隱藏。

所有管理端 API 都需要管理員 session 與 MFA；寫入請求另需 CSRF 驗證。候選網址僅接受 `http`／`https` 的 `.edu.tw` 或 `.gov.tw` 網域，不接受 IP、userinfo 或非標準 port。管理介面不要求查證來源；API 仍保留舊來源欄位，以兼容既有候選資料，發布不依賴這些欄位。

## 列出候選資料

```http
GET /api/v1/admin/admissions/program-links?status=all&q=臺灣大學&limit=50&offset=0
```

`status` 可用 `all`、`draft`、`published`、`unpublished` 或 `rejected`；省略時等同 `all`。`q` 搜尋校名、科系名稱及代碼。清單以目前公開顯示年度內最新一筆已上架校系資料為基礎。

## 自動儲存候選連結

```http
PUT /api/v1/admin/admissions/program-links/001/023
Content-Type: application/json
```

```json
{
  "school_url": "https://www.example.edu.tw/",
  "school_source_url": "",
  "department_url": "https://dept.example.edu.tw/",
  "department_source_url": "",
  "collego_url": "https://collego.edu.tw/Highschool/DepartmentIntro?dept_id=00000",
  "collego_source_url": ""
}
```

此操作只建立或更新候選資料，狀態回到 `draft`；公開頁不會因此改變。`*_source_url` 欄位可留空，管理介面不會要求填寫或查證來源。

## 上架

```http
POST /api/v1/admin/admissions/program-links/001/023/publish
Content-Type: application/json
```

```json
{ "reason": "管理員確認上架" }
```

至少須有一個網址。上架只覆寫有填寫的欄位；空白欄位會沿用目前公開連結。學校官網會套用到該校各科系，系網和 ColleGo! 則套用到指定科系。異動會寫入 `audit_log`，並清除招生資料快取。

## 下架

```http
POST /api/v1/admin/admissions/program-links/001/023/unpublish
```

下架後，公開招生資料中的校網、系網與 ColleGo! 欄位會一併隱藏；候選與既有連結仍保留在資料庫，之後可重新上架。異動會寫入 `audit_log`，並清除招生資料快取。
