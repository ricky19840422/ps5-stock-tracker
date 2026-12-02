# 🎮 PS5 / PS5 Pro 台灣電商無溢價雲端追蹤器

不用開電腦、完全免費在 **GitHub Actions** 雲端 24 小時自動跑，採用 **高頻連續巡邏模式（每 45 秒掃描一輪、每 5 分鐘自動交棒）** 追蹤台灣 **12 大電商與官方授權通路**（**PChome 24h、momo 購物網、Sony Store 台灣官網、Yahoo 購物中心、博客來、巴哈商城、東森購物、燦坤線上購物、神腦生活、遠傳 friDay 購物、全國電子、Coupang 酷澎**），發現「**有貨且沒有溢價**（含合理原價同捆組）」的 PS5 / PS5 Pro **當秒立刻**推播精美卡片到您的 **LINE**！

---

## ✨ 特色功能

- **☁️ 100% 雲端免費運行**：透過 GitHub Actions 每 5 分鐘自動掃描，完全不用開電腦、免綁信用卡。
- **🛡️ 智慧防溢價引擎**：
  - 自動排除二手、福利品、配件（手把/光碟機單賣/SSD/電視/PS Portal/PSVR2）與黃牛溢價主機。
  - **合理原價同捆組識別**：若包含原廠光碟機、第二支 DualSense 手把或 1~2 片遊戲，會自動估算合理官方加價並放行，同時擋掉動輒四萬的清倉大禮包！
- **💰 保護 LINE 免費 200 則/月額度**：
  - 內建去重與冷卻機制（預設同商品 6 小時內不重推；若**缺貨後補貨**或**降價滿 NT$300** 則立刻推播）。
  - 同一輪發現多筆有貨商品時，自動合併成 **1 則 LINE 輪播卡片（Flex Carousel）**，只扣 1 則推播額度，點擊按鈕直接跳轉搶購！

---

## 🚀 5 分鐘零程式碼雲端部署教學

### 第一步：建立 LINE 官方帳號並取得兩個金鑰（免費）

> 💡 LINE Notify 已停用，本專案使用官方免費的 **LINE Messaging API**（每月免費 200 則推播，搭配本程式的去重機制非常夠用）。

1. 前往 [LINE Developers Console](https://developers.line.biz/console/) 並用您的 LINE 帳號登入。
2. 點選 **Create a new provider**（隨便取名，例如 `MyAlerts`）。
3. 點選 **Create a Messaging API channel**（可由系統引導建立一個 LINE 官方帳號，名稱可填 `PS5 補貨通知`）。
4. 取得 **`LINE_USER_ID`**：
   - 進入剛建好的 Channel → 點上方 **Basic settings** 分頁 → 捲到最下方找到 **Your user ID**（`U` 開頭的一長串英文數字）→ 複製起來。
5. 加自己機器人為好友 & 取得 **`LINE_CHANNEL_ACCESS_TOKEN`**：
   - 切換到 **Messaging API** 分頁。
   - 用手機 LINE 掃描頁面上的 **QR code**，將這個機器人加為好友（一定要加好友才收得到推播！）。
   - 捲到最下方找到 **Channel access token (long-lived)** → 點 **Issue** 產生金鑰 → 複製起來。

---

### 第二步：上傳到 GitHub（免開電腦雲端跑）

> ⚠️ **重要省錢技巧**：建議將 GitHub Repository 設為 **Public（公開）**！
> - **Public 倉庫**的 GitHub Actions 是 **完全免費、無限分鐘數**（每 5 分鐘跑 24 小時也不會收費）。
> - 您的 LINE 金鑰存放在 **GitHub Secrets** 裡，即使倉庫是 Public 也完全加密保密，沒有人看得到！
> - 如果您堅持設為 Private（私人）倉庫，GitHub 免費額度為每月 2,000 分鐘，請將 `.github/workflows/tracker.yml` 裡的 `*/5 * * * *` 改為 `*/25 * * * *`。

1. 登入 [GitHub](https://github.com/) → 建立一個新 Repository（例如 `ps5-stock-tracker`，建議選 **Public**）。
2. 將本資料夾所有檔案上傳（或使用 Git push）到該 Repository。
3. 在該 Repository 頁面點選上方 **Settings** → 左側選單 **Secrets and variables** → **Actions** → 點 **New repository secret**，依序新增這兩個 Secret：
   - Name: `LINE_CHANNEL_ACCESS_TOKEN` → Secret: 貼上剛才的 Channel access token
   - Name: `LINE_USER_ID` → Secret: 貼上剛才 `U` 開頭的 Your user ID

---

### 第三步：一鍵測試手機收通知！

1. 回到您的 GitHub Repository → 點上方 **Actions** 分頁。
2. 若上方出現提示按鈕，點選 **I understand my workflows, go ahead and enable them** 啟用排程。
3. 點左側 **PS5 / PS5 Pro 無溢價庫存追蹤** → 點右側 **Run workflow**：
   - 勾選 **「發送一則 LINE 測試通知」** → 點綠色 **Run workflow** 按鈕！
4. 約 30 秒後，您的手機 LINE 就會收到「✅ PS5 / PS5 Pro 雲端追蹤機器人連線成功！」的訊息，代表大功告成！之後每 5 分鐘都會自動幫您盯盤。

---

## ⚙️ 自訂價格上限與指定商品網址（`config.json`）

您可以直接在 GitHub 網頁上編輯 [`config.json`](./config.json) 來調整設定（不需改任何程式碼）：

| 設定欄位 | 預設值 (NT$) | 說明 |
| --- | --- | --- |
| `pricing.models.ps5_pro.maxStandalonePrice` | `28000` | PS5 Pro 單主機最高接受價（參考 2026 台灣官方價 $27,680） |
| `pricing.models.ps5_slim_disc.maxStandalonePrice` | `20500` | PS5 Slim 光碟版單主機最高接受價（參考官方價 $20,180） |
| `pricing.models.ps5_slim_digital.maxStandalonePrice` | `18500` | PS5 Slim 數位版單主機最高接受價（參考官方價 $18,180） |
| `pricing.bundle.allowFairBundles` | `true` | 是否通知合理原價同捆組（想只買單主機可改 `false`） |
| `pricing.bundle.maxExtraOverMsrp` | `6500` | 同捆組最多可比單主機原價多出多少元（擋掉超貴大禮包） |
| `notification.cooldownHours` | `6` | 同一個持續有貨的商品幾小時內不再重複通知 |

### 進階技巧：監控特定商品網址（搶首發最準！）
如果您在 PChome、momo、Coupang 或 Sony 官網看到某個「目前缺貨、但確定是原價」的商品頁，可以直接把網址貼進 `config.json` 對應電商的 `watchUrls` 陣列中，程式會直接直連該商品頁盯盤，比搜尋結果更快發現補貨！

---

## 📌 各電商平台注意事項

- **PChome 24h**：直接查詢官方 JSON 搜尋與 `prodapi/button` 即時庫存 API，準確率最高。
- **Sony Store 台灣官網**：已預設直連 PS5 Pro (`CFI-7022B01`)、PS5 Slim 光碟版 (`CFI-2018A01`)、數位版 (`CFI-2018B01`) 官方商品頁。
- **momo 購物網**：優先使用搜尋 API 並自動備援行動版網頁，且會針對候選商品做單頁真實庫存驗證。
- **Coupang 酷澎**：酷澎的邊緣防護偶爾會阻擋海外雲端機房 IP（如 GitHub Actions）；遇到阻擋時程式會安全略過酷澎並於日誌提示，**不會影響 PChome / momo / Sony 官網的正常通知**。

---

## 💻 本機測試指令（選用）

```bash
npm install
npm test              # 執行防溢價與去重邏輯單元測試
npm run dry-run       # 實際掃描電商並列印結果（不發 LINE）
npm run test-notify   # 測試發送 LINE 通知（需先建立 .env）
```
