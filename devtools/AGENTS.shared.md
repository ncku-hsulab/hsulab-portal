# HsuLab 兩個專案的共用開發規則

工作區有兩個獨立 repo：`website` 是實驗室網站，`portal` 是自行開發的統一入口與基礎設施管理。各 repo 的 `REQUIREMENTS.md` 記錄功能與待決事項。H015-01 logo 已於 2026-09-30 確認，幾何與配色以 `website/src/features/brand/lib/mark.ts` 為準；其餘網站名稱、內容、視覺識別及部分技術選型仍在討論。不要自行捏造研究成果、人員或品牌素材。開始實作前先確認專案既有設定與鎖檔，遵守已選的套件管理器。

共用來源由 `portal/devtools/` 保存：`skills/`、`skills-lock.json`、`codex.toml` 與本檔。工作區根目錄及兩個 repo 的標準探索路徑以符號連結使用同一份來源。不要建立會分歧的副本；這些是開發工具，不是網站執行期依賴。現有 8 個 GSAP skills 對兩個 repo 都可見；只在任務相關時使用。MCP 設定限於專案，OAuth 憑證留在使用者的客戶端憑證儲存，不複製進 repo。

## 程式碼組織

新增或修改程式碼時，依任務相關部分參照 [CODING_STYLE.md](CODING_STYLE.md)。以功能邊界、清楚的資料流和可驗證行為為準，不為了套資料夾模板或行數目標重構無關程式。新 JavaScript／TypeScript 服務優先使用 Bun 管理依賴；已有鎖檔的 repo 保留原流程，遷移需連同鎖檔、mise 設定與檢查指令一起驗證。portal 的身份與管理後端已確認採 Node.js／TypeScript／Prisma；套件管理器與身份服務執行時分開決定，Bun runtime 需另驗證。

需要平行委派時，先參照 [AGENT_WORKERS.md](AGENT_WORKERS.md) 決定是否值得開子代理及其檔案所有權；這不是每次工作都要啟動 agent 的指令。UI 工作另讀 [UI_STACK.md](UI_STACK.md)；網站 UI 工作也須讀取兄弟 repo 的 `design.md`，並區分目前原型與已核定的設計。

正式實作前，從磁碟重新讀取兩個 repo 相關的 `AGENTS.md`、`REQUIREMENTS.md`、本檔、`CODING_STYLE.md` 與當前程式／設計狀態，不以先前對話摘要取代。規格中的「建議」「候選」及現有視覺原型不等於使用者已核定。每一階段若發現未核定的產品需求、頁面體驗、內容、技術選型、資料／API 契約、安全或部署決策，由主代理先提出選項、建議與影響，主動詢問使用者並等確認後再實作該決策；子代理不能代替使用者決定。已核定範圍內的例行程式細節依本規範執行，避免把每個變數名稱都當成產品決策。

## 每次做 UI 前

1. 先釐清該區塊要傳達什麼資訊、訪客要做什麼，再看現有頁面、品牌素材與元件。
2. 先查可組合的現成元件與動效，優先看 [Great UI](https://www.great-ui.com/components)，也可查 [React Bits](https://www.reactbits.dev/)、[Motion Primitives](https://motion-primitives.com/docs)、[Magic UI](https://magicui.design/) 等。針對導覽、logo、頁面切換、捲動敘事等需求，提出 1–3 個具體候選和來源連結。
3. 對每個候選檢查：是否適合實驗室的研究形象、React／框架相容性、依賴與授權、手機與鍵盤操作、減少動態效果設定、載入成本。需要改造時，沿用元件的有效部分並調整字體、色彩、節奏與內容；不要原樣拼貼，也不要因為元件存在就硬塞進頁面。
4. 選定方向後才實作，並在瀏覽器檢查桌面、手機、互動狀態與動效。避免制式漸層、滿版卡片堆疊、無意義的飄動和千篇一律的「AI 生成感」。

### 登入後介面要像 App，不是網頁（2026-12-02 使用者回饋）

登入後介面的根本規範是 `hsulab-ui` repo 的 [DESIGN.md](https://github.com/ncku-hsulab/hsulab-ui/blob/main/DESIGN.md)（設計語言：原則、tokens、字體、動效、文案），共用元件來自 `@ncku-hsulab/ui`（GitHub Packages，各 app 釘版本）；不要在 app 內複製或另做同類元件，要改先改套件再升版。Portal 與網站管理區的頁面範本以 `portal/docs/UI-PATTERNS.md` 為準；新頁面一律從範本組成，不自行拼版面。三者衝突時以 DESIGN.md 為準。

- 文案學 Apple：一行說清楚。標題是 2–6 字的名詞，按鈕是動詞，每組最多一行註腳，較長的說明放在 ⓘ 後面或刪除。不要行銷腔或「AI 感」句子，也不要重述標題。生物辨識一律寫 Passkey，不寫 Touch ID、Face ID 或指紋。
- 結構學 iOS／iPadOS：
  - 不把不同類的項目由上到下堆成一頁長網頁，改用設定式的分組清單。
  - 手機點進子頁，iPad 與桌面用固定側欄的分割畫面。
  - 大標題在捲動時縮成固定導覽列。
- sticky：導覽列、分頁、搜尋與篩選列固定不動，內容捲動不得帶動它們。分頁只在一行放得下時使用，不能左右滑；橫向捲動區不得同時能上下捲。
- 驗收：
  - 每次在 375（觸控）、820、1180、1440 寬度實際點過，並附截圖。
  - 快速連點、返回、中斷轉場時，不得出現白畫面或畫面沒填滿。
  - 送出前自己用使用者的路徑走一次。

## 優先探索的例子

- [Animated Path](https://www.great-ui.com/components/animated-path)：拿實驗室真正的 SVG logo 評估首次進站的路徑描繪與填色動畫。先確認 logo 的路徑是否適合，再決定是否使用；不要把範例圖案當成實驗室 logo。內容應能直接顯示，動畫可略過，減少動態效果時顯示靜態 logo。
- [Floating Menu](https://www.great-ui.com/components/floating-menu)：評估作為網站導覽。檢查研究、計畫、成員、成果、聯絡等真實頁面結構，並驗證手機、鍵盤、焦點及關閉行為。
- [Great UI Page Transitions](https://www.great-ui.com/components/curtain-page-transition)：可研究轉場與品牌節奏，但先比較瀏覽器原生 View Transitions 與現有路由機制。轉場不能拖慢導航、遮住內容或在每頁重播載入動畫。

## 動效實作

文字超連結優先評估 [Great UI Animated Link](https://www.great-ui.com/components/animated-link)，由共用連結元件與文章／自訂頁面的內容渲染器統一套用。正文、導覽與主要行動可用不同的固定變體；保留正文換行、鍵盤焦點、減少動態效果及正常導航行為。公開網站可有較鮮明的品牌動效；登入後工作區以高頻操作的清晰與效率為優先。

專案已安裝官方 GSAP skills 於 `.agents/skills/`。依工作內容讀取對應的 `gsap-core`、`gsap-timeline`、`gsap-scrolltrigger`、`gsap-plugins`、`gsap-react`、`gsap-performance` 等 skill；不要只靠記憶寫 GSAP API。序列、SVG 與捲動敘事可用 GSAP；採用 Great UI 元件時先尊重其現有 Motion 實作，避免在同一元素上讓兩套動畫互相控制。動畫須處理重複進入、離開頁面時的清理，以及 `prefers-reduced-motion`。

## 暫定技術方向

前端優先評估 TanStack Start、React、TypeScript；portal 身份／管理後端已確認採 Node.js／TypeScript／PostgreSQL／Prisma，Prisma schema 產生資料存取型別，API 契約產生前端型別與 OpenAPI 文件，避免手寫重複型別；契約來源與套件版本待核定。2026-09-30 使用者已核定兩個 repo 統一 Bun 套件管理與 GitHub Actions 打包；2026-10-08 approved production delivery uses existing K3s Flux controllers to pull GHCR release metadata; GitHub hosted Actions only builds and publishes. The local receiver preserves backup → migration → update ordering. Kubernetes CronJobs and release backup Jobs transfer encrypted recovery copies to NAS; Actions must contain no NAS/cluster SSH credential. Production compute/data remain on PVE 10.70.1.10, K3s VM 111 (10.70.50.1). The runbook is portal/deploy/k8s/README.md; 網站使用 Bun 正式 SSR server，身份服務的 runtime 相容邊界仍依驗證處理。先讀 [TanStack llms.txt](https://tanstack.com/llms.txt) → [Start 文件索引](https://tanstack.com/start/latest/llms.txt) → 本次工作相關頁面，勿把整套生態全部安裝。Query、Form、Table 依實際互動使用；TanStack DB 不是 PostgreSQL 的替代品。

Great UI 範例的 `next/link` 應改接所選路由與正常的 HTML 連結語意，不以元件範例反過來限定整個框架。保留現有 Motion 動效或以更簡單的 CSS 達成，不重寫無必要的動畫系統。

建立前端專案時，優先評估 Oxlint 與 Oxfmt 作為快速檢查和格式化工具，不加入 ESLint。啟用實際需要的 React 與 JSX 無障礙規則，並另跑 TypeScript 型別檢查。先確認官方目前對實際檔案格式的支援，再定下命令與設定。只在專案內安裝依賴，不改全域工具。

## 編輯內容、SEO 與安全邊界

- 文章與自訂頁優先採 Tiptap 結構化文件與共用伺服器渲染器；讀取 [Tiptap 文件索引](https://tiptap.dev/docs/llms.txt)。HTML 匯入先經伺服器白名單清理與結構驗證，安全 HTML 區塊也遵守同一規則。禁止任意腳本、事件屬性與不安全網址，不因作者是管理員而略過。
- 正文 `<a href>` 在內容渲染時統一套用文字連結樣式，支援預覽與 SSR；不得靠載入後掃描 DOM 才建立連結，也不得把整個編輯器送到公開閱讀頁。程式碼區塊內的 HTML 範例保持純文字。
- 首頁全螢幕開場與區段吸附只用於適合的展示段落；先評估原生 CSS，複合敘事再用 ScrollTrigger。不要讓多個系統同時控制同一捲動位置。正文、表單、手機及 reduced-motion 須有自然閱讀方式。
- 公開內容的 HTML、標題、canonical、分享資訊與可爬取連結在首個伺服器回應中提供；動效是漸進增強，不得擋住主要內容或破壞返回位置。草稿、內部頁、附件、搜尋、快取與預覽均依相同權限保護。
- Server Functions 也是可被直接呼叫的端點。伺服器端驗證輸入、操作／物件／欄位權限、CSRF、限流與資源上限；不能把型別安全或隱藏按鈕當授權。詳細安全驗收見 REQUIREMENTS.md。
- 預約以網站資料為唯一正式狀態；站內與 email 共用狀態變更通知。信件連結只導向確認頁，GET 不執行接受／取消。確認後才進入正式行事曆與可匯出的 ICS；取消、改期與寄信失敗處理不得造成狀態分歧。

## CI：PR 上的 CI 是關卡，本機只跑相關檢查（2026-12-11 使用者決定）

2026-12-09 曾規定「推送前本機必須跑完 `mise run ci`」。結果代理一天在本機跑幾十次完整 CI，開發機 SSD 一天寫入約 700 GB。2026-12-11 改成以下規則：

- 每個 repo 只有一個入口 `mise run ci`，內容與 CI workflow 完全相同；workflow 只呼叫它（加上平台矩陣），不在 YAML 裡另寫測試步驟。新增檢查一律加進這個入口。本機能跑，但不是每次推送都要跑。
- **關卡在 PR**：程式變更一律開 PR，等 PR 的 CI 全綠才合併；不直接推 main。只改文件、規則、規格書的變更可以直接推。
- **本機只跑改到的部分**：推送前跑受影響套件的型別檢查、lint、單元測試，例如 `go test ./internal/daemon/sshd/...` 或單一測試檔，不跑整套。改到資料庫 schema、跨模組契約，或 CI 失敗需要重現時，才在本機跑完整 `mise run ci`。
- **CI 紅了先讀 log**：找出原因再修，修正累積成一次推送；不要邊推邊猜。測試偶發失敗時，先確認跟這次變更無關，再重跑該 job；同一個測試偶發失敗兩次以上，就修測試。
- **少寫磁碟**：
  - 測試用的資料庫、物件儲存容器，資料放在 tmpfs（`--tmpfs`），並關掉 `fsync`。
  - 不要清除 Go、Bun 的快取，清掉之後全部重建，反而寫得更多。
  - 不要讓長時間迴圈不停寫 log。
- 需要資料庫或服務的測試，由入口自行啟動拋棄式容器，使用隨機空閒埠（或 `CI_PG_PORT`）；不得寫死埠號，尤其不得用 Keyway 的 3001、3002、5174、55432、32772、32773、59000。
- Windows 等本機不能跑的平台，交給 PR CI 驗證；仍要避免平台相關假設，例如路徑分隔、權限位、行尾。
- 只修測試讓它過，不放寬被測的安全規則；行為改變要同時改測試與說明。
