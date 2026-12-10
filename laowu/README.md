# 老屋簡易評估（GitHub 版）

放在 GitHub 的問卷網站。網頁由 GitHub Pages 提供，回覆直接存進 Firebase 資料庫（Firestore），不經過 Google 試算表和 Apps Script。

流程：講座 → 加 LINE → 在 LINE 裡點開問卷 → 填完自動顯示簡易評估 → 對方選「想往下談」或「先不用」→ 後台追蹤（看現場 → 方案確認 → 簽約 → 開工）。

| 網址 | 用途 |
|---|---|
| `你的網站/laowu/` | 老屋簡易評估問卷（後面可加 `?src=來源標記`）|
| `你的網站/laowu/?f=代號` | 後台自己建的其他問卷 |
| `你的網站/laowu/admin/` | 後台（Google 帳號登入）|

## 上線前要做的設定（一次性）

1. **Firebase 專案**：到 <https://console.firebase.google.com> 用現有的專案（例如 MAX 工具箱那個）或建一個新的。
2. **登入方式**：Authentication → Sign-in method → 啟用「Google」。
3. **授權網域**：Authentication → Settings → 授權網域，加入這個網站的網域（例如 `aihong-lab.github.io`，有自訂網域就加自訂網域）。
4. **資料庫**：Firestore Database → 建立資料庫（正式模式）。已經有就跳過。
5. **安全性規則**：Firestore Database → 規則。
   - 新專案：把 `firestore.rules` 整份貼上，發布。
   - 專案裡已經有別的規則（例如工具箱的 `match /users/...`）：**不要整份蓋掉**。把 `firestore.rules` 裡的 `function isLaowuAdmin() {...}` 和 `match /surveys/{sid} {...}` 這兩段，加進現有規則的 `match /databases/{database}/documents { ... }` 裡面，再發布。
   - 管理員清單在 `isLaowuAdmin()` 裡，預設只有擁有者一個帳號。要加人就加 Email。
6. **填設定**：專案設定 ⚙️ → 你的應用程式 → 網頁應用程式 → 複製 `firebaseConfig`，填進 `config.js` 的 `window.LAOWU_FIREBASE`，提交。這一段是公開資訊，放在網頁裡沒問題；誰能讀寫資料由第 5 步的規則決定。
7. **合併到 main**：GitHub Pages 發布後，打開 `你的網站/laowu/admin/` 用管理員帳號登入，確認進得去。
8. **實測**：用 `你的網站/laowu/?src=test` 填一次 → 看到簡易評估 → 選「想，請跟我聯絡」→ 後台「名單」出現這一筆、有「想往下談」的標記。測完在 Firebase 控制台把那筆測試資料刪掉。

## LINE

- **把問卷放進 LINE**：在 LINE 官方帳號管理畫面，把圖文選單或歡迎訊息的連結設成問卷網址（建議加 `?src=line`）。
- **自動認出是哪個 LINE 好友（選用）**：在 `config.js` 填 `LAOWU_LIFF_ID`。之後從 LINE 裡打開問卷的人，名單上會顯示他的 LINE 名稱。取得方式寫在 `config.js` 裡。這一段還沒有實際接過 LINE 測試。
- **目前沒有的功能**：新名單的 LINE 通知、從後台發 LINE 訊息、記錄 LINE 對話。這些需要一支一直開著的伺服器程式來保管 LINE 權杖，GitHub 網頁做不到，要另外加（Firebase 雲端函式或其他）。

## 檔案

| 檔案 | 用途 |
|---|---|
| `config.js` | 設定：Firebase、LINE 連結、LIFF ID。只有這個檔案需要填 |
| `index.html` | 問卷頁 |
| `eval.js` | 自動簡易評估的規則和文字（**草稿，對外內容，上線前要核准**）|
| `shared.js` | 問卷頁和後台共用：內建問卷的題目、名單流程的狀態、資料庫連線 |
| `admin/index.html` | 後台：問卷清單、編輯題目、統計圖表、回覆清單與匯出、名單追蹤 |
| `admin/qrcode.js` | 產生 QR code 的元件（qrcode-generator 1.4.4，MIT 授權，未修改）|
| `firestore.rules` | 資料庫安全性規則（要貼到 Firebase 控制台才會生效）|

## 資料結構（Firestore）

```
surveys/{問卷代號}                      問卷內容：name、state（上線／關閉）、def（題目）
surveys/{問卷代號}/responses/{編號}     每一筆回覆：at、src、a（答案）、status、next、log、lineAdded、line
surveys/{問卷代號}/intents/{編號}       簡易評估後「要不要往下談」的回答：want（yes／no）
```

內建的老屋簡易評估代號是 `laowu`。它的題目寫在 `shared.js`，後台只能改文字和選項，不能增減題目。

## 要知道的限制

- 任何人都能送出回覆（問卷本來就是公開的），規則只擋格式不對的資料，擋不了有人惡意大量亂填。真的遇到再加 Firebase App Check。
- 答案的內容檢查（必填、電話格式）是在填問卷的網頁上做的。
- 刪除問卷會連同回覆一起刪掉，救不回來；要留底請先在後台匯出 CSV。
- 回覆清單一次最多載入最新的 5000 筆。
- 舊的 Google 版問卷（Apps Script 網址和它的 QR code）不會自動轉到這裡，兩邊的資料也不互通。
