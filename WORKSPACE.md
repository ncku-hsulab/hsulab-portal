# HsuLab 雙專案工作區

兩個獨立的本地 Git repo（`main`）：`website` 已有首頁原型與 Git 記錄；`portal` 尚無應用程式或初始 commit。沒有正式部署。這份文件是工作區入口，完整產品規格分別保留在各 repo。

## 目錄與邊界

```text
lab-website/                      # 工作區容器，不是第三個 repo
├── README.md                     # 連到本文件
├── AGENTS.md                     # 連到共用開發規則
├── .agents/skills                # 連到共用 GSAP skills
├── .codex/config.toml            # 連到共用 MCP 設定
├── skills-lock.json              # 連到共用 skill 來源鎖檔
├── website/                     # B：獨立 Git repo
│   ├── AGENTS.md
│   ├── REQUIREMENTS.md
│   ├── .agents/skills            # 同一份來源
│   └── .codex/config.toml        # 同一份來源
└── portal/                       # A：獨立 Git repo
    ├── AGENTS.md
    ├── REQUIREMENTS.md
    ├── WORKSPACE.md
    ├── .agents/skills            # 同一份來源
    ├── .codex/config.toml        # 同一份來源
    └── devtools/                # 共用開發工具的唯一版本化來源
        ├── AGENTS.shared.md
        ├── UI_STACK.md
        ├── codex.toml
        ├── skills-lock.json
        └── skills/
```

工作區名稱沿用既有 `lab-website`，沒有額外更名。可在工作區一起開發，也可各自開啟 repo；Git 操作在對應子目錄執行。

- [A 完整需求：入口、身份與 infra](REQUIREMENTS.md)
- [B 完整需求：實驗室網站](../website/REQUIREMENTS.md)
- [共用 UI／GSAP／SEO／安全開發規則](devtools/AGENTS.shared.md)
- [共用 UI 技術方向、候選與待決事項](devtools/UI_STACK.md)

本文件的相對連結以 canonical 位置 `portal/WORKSPACE.md` 為準；從根目錄 README 的符號連結瀏覽時，請依上述目錄找到各文件。

## 共用 skills、MCP 與規則

兩個 repo 使用相對符號連結，不複製兩套。共用來源放在 `portal/devtools/`，因此只有兩個 Git repo；未建立額外工具 repo 或套件發布流程。

GSAP 官方完整 8 個 skills：`gsap-core`、`gsap-frameworks`、`gsap-performance`、`gsap-plugins`、`gsap-react`、`gsap-scrolltrigger`、`gsap-timeline`、`gsap-utils`。原始來源鎖檔保留；Libraries.dev 不在專案 skills 內。修改共用規則或更新 skills 只改這一處，更新後檢查兩個 repo 的符號連結仍指向相同來源。

共同 MCP 設定目前包含：

| 名稱 | 作用 | URL |
| --- | --- | --- |
| cloudflare | Cloudflare API 工具 | `https://mcp.cloudflare.com/mcp` |
| cloudflare-docs | Cloudflare 官方文件 | `https://docs.mcp.cloudflare.com/mcp` |

這是專案層設定，不會移除或複製原有使用者層 MCP／客戶端連接器；GitHub 等既有客戶端連接器仍由原本的安裝與授權管理。共用設定不等於共用秘密，OAuth／API 憑證不得存入 Git；兩個人使用同一 repo 時仍以各自授權操作。

2026-09-25 實際檢查（本機 `codex-cli 0.155.1`）：

- `skills/list` 在兩個 repo 都辨識到同樣 8 個 `repo` scope、enabled 的 GSAP skills，canonical 路徑完全一致，沒有專案 skill 載入錯誤。
- `config/read` 在兩個 repo 都找到共用 MCP 的 project layer；目前兩個新 repo 未受信任，回傳明確的 disabled reason。因此只能說設定與探索路徑已建立，不能說此專案層已啟用或 MCP 已完成連線測試。
- 下次從 Codex 開啟各 repo，需由使用者確認信任這兩個確切專案目錄，再重新檢查生效設定。未修改使用者的全域設定或信任清單；既有 MCP 能使用，也不代表這份 project layer 已啟用。

Codex 專案設定需 trusted project；skills 支援符號連結。參考 [官方專案設定](https://developers.openai.com/codex/config-basic/)、[skills](https://developers.openai.com/codex/skills/)、[MCP](https://developers.openai.com/codex/mcp/)。

## Clone 與維護

保留同一父目錄下 `website/`、`portal/` 的兄弟關係，repo 內相對符號連結即可使用。只 clone `website` 時，應用建置仍應獨立；若要使用這套共用 Codex 開發工具，需同時取得相鄰的 `portal`。工作區根目錄的便利連結不是任何 repo 的內容；沒有它們也能在子 repo 內工作。

兩個 repo 各自有依賴、lockfile、CI、資料庫、部署與發布週期。未選版本前不建立空的 package／Prisma schema；後續先盤點設定，用 mise 固定 runtime，以 repo 鎖檔固定依賴，不安裝全域套件。開發工具共用不得變成 production import、共用資料庫或執行期檔案依賴。

## A：單一入口與基礎設施管理

1. 無密碼中央帳號：管理員建立 username／email、啟用／停用、Passkey、email code、GitHub／Discord 登入及安全綁定、TOTP 額外驗證、復原碼、session／裝置撤銷、管理員重設與稽核。
2. 簡單 RBAC：平台角色與應用角色；目錄顯示、允許登入、應用內角色分開；書籤僅控制入口可見，不冒充目的網站授權。
3. 應用入口：分類、搜尋、收藏、最近使用、維護狀態；管理員新增應用與分類，圖示在伺服器重編碼後存既有 S3。
4. 自製 SSO：第一版同時有 OIDC Provider、SAML IdP、Traefik 前置驗證；禁止 authentik。使用受維護的協定／密碼學函式庫，自行實作帳號、登入與復原流程、session、角色、管理 UI、持久化及整合。
5. GitHub org：符合角色的已綁定成員自動排程邀請，顯示 pending／accepted／failed，webhook 加定期對帳；只處理平台納管的成員資格。
6. Cloudflare：Tunnel／VNet／CIDR／Split Tunnel 與存取政策的盤點、diff、套用、回復與驗證；管理員 account 邀請依實際方案和憑證權限支援，不假定能替使用者接受。
7. 動態反向代理：域名前綴＋核准 suffix 下拉、origin、TLS、角色／SSO；DNS／路由／憑證預檢，版本化發布，實驗室代理保留已驗證本機配置。
8. 同步中心：本地快照、工作佇列、provider 預算、webhook／有界核對、寫後讀回、三方 diff、衝突與重試；前端從本站接收更新，不逐頁重打外部 API。
9. 安全維運：秘密輪替、權限撤銷時限、審計、恢復測試、供應商故障降級與登入服務資源隔離。

## B：實驗室網站

1. 公開形象：全螢幕首幕、研究主張、代表成果、消息、團隊與加入入口；短展示段可吸附／GSAP 敘事，閱讀頁保持自然捲動。
2. 研究內容：研究方向、專案、論文／其他成果；有序作者、外部共同作者、共同第一／通訊作者、DOI／PDF／程式碼／資料集／引用與相關內容。
3. Blogs／自訂頁：Tiptap 類型編輯器、結構化正文、安全 HTML 匯入、媒體／表格／程式碼／公式；連結在共用 SSR 渲染器套動效，草稿、送審、發佈、修訂、預覽及衝突處理。
4. 成員：中央帳號綁定、學術身分、現任／歷屆、管理員排序與可見性；個人區塊排序、精選、版型與訪客預覽，不開放任意腳本。
5. 個人工作區：今日安排為主，待回覆預約、待審稿件、公告與接續草稿有優先層級，不把所有功能排成同權重卡片。
6. 行事曆／預約：時區、重複活動與單次例外、私人忙碌狀態、可約時段／緩衝／期限、接受／婉拒／撤回／取消；改期須重新確認，交易防止重複佔時段。
7. 通知／ICS：網站可完成全部操作，email 只提醒及導回網站；GET 不變更預約。確認後才提供 ICS，取消／改期通知；單次下載不冒充外部行事曆即時同步。
8. 權限與 SEO：中央授予應用角色，B 執行資料權限；SSR、公開 sitemap、canonical／OG、結構化資料、搜尋、可存取性、效能、私密資料快取隔離。
9. 防濫用與維運：API 物件／欄位權限、CSRF、HTML／上傳防護、昂貴查詢／預約／寄信配額、操作紀錄與可還原備份。

## 跨系統規則與技術候選

A 管帳號，B 管成員及內容；以已驗證 `(issuer, subject)` 關聯，不用 email 當永久識別。角色事件可驗簽、去重、補拉；初始建議一般授權最多 5 分鐘、管理授權新鮮度 60 秒，實作時用故障演練驗證。公開網站不依賴 A 即時回應；可選摘要可以降級；身份服務故障仍會影響新登入和續期，不宣稱完全無依賴。

已確認：A 的 dashboard 前後端分離，身份與管理後端採 Node.js／TypeScript、PostgreSQL／Prisma、版本化 API，並偏好自動產生型別；新服務用 Bun 管理依賴，身份服務先以 Node.js 執行，Bun runtime 另驗證。先前 Go PoC 與其依賴已移除，不是 SSO 驗收證據。API 契約來源、具體套件版本、資料模型及同源部署方式待核定。B 的前端優先評估 TanStack Start／React／TypeScript；原型仍保留現有 npm 鎖檔，是否遷移 Bun 待使用者回答。UI 的 shadcn／Tailwind 等方向見 [UI_STACK.md](devtools/UI_STACK.md)。B 評估 Tiptap、選定的 Great UI 元件與 GSAP；兩邊新前端套件只按需加入，不使用 ESLint。

第一版的三種 SSO 不延後；先完成身份／協定互通原型及 B 接入，再實作內容與預約、供應商同步和 infra 發布。品牌素材、正式網域、部署、郵件供應商、GitHub／Cloudflare／S3 資源與 SAML 測試應用仍待確認。未寄出任何 org／Cloudflare 邀請，也未變更 DNS、Tunnel 或 Traefik。
