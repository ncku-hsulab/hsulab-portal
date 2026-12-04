# Portal and infrastructure repository

開始工作前讀取 `devtools/AGENTS.shared.md`，再讀 `REQUIREMENTS.md`。此 repo 負責自行開發的帳號／SSO、應用入口、GitHub／Cloudflare 整合與 Traefik 設定管理。

- 使用者明確要求自行開發，禁止採用 authentik。帳號、session、角色、登入／復原流程、管理介面及整合服務由此 repo 實作。WebAuthn、OIDC、SAML、JWT 使用受維護的協定與密碼學函式庫，不能把函式庫的能力或認證說成整個系統已通過驗證。
- 後端採 Node.js／TypeScript／PostgreSQL／Prisma，新服務以 Bun 管理依賴；身份服務先以 Node.js 執行，Bun runtime 需另驗證。dashboard 與後端分離，以版本化、可產生型別的 API 契約連接。不要恢復先前的 Go PoC 或 Go 資料存取方向。
- 第一版同時支援 OIDC、SAML IdP、Traefik 前置驗證及書籤；SAML SP／社群登入 client 與 SAML IdP 是不同角色，不能混淆。
- 所有角色授予在此維護；應用程式仍負責自己的資料物件與欄位授權。顯示書籤只控制入口可見性。
- GitHub／Cloudflare 管理 API 經同步工作與本地快照；支援變更比對、去重、每供應商預算、Retry-After、針對性核對與前端進度通知。不得讓每次頁面 render 或每個使用者輪詢都直接呼叫供應商管理 API。2026-10-02 使用者另指定 Portal 信箱由自有 Email Worker 提供應用 API、按需讀取，不做 NAS 信件同步；儲存與 mailbox ACL 的待決範圍見 `MAILBOX-PLAN.md`。
- 寫入 Cloudflare、GitHub、DNS、路由或帳號前讀取精確目標、權限與現況。規格工作不等於實際套用基礎設施；不操作未授權的帳號或寄送邀請。
- Traefik 原生 provider 負責路由；驗證元件負責身份／角色。未核可配置不發布，離線沿用已驗證配置；權限撤銷與憑證到期有明確時限，不能無限離線放行。
- `devtools/` 是兩個 repo 的共用 skills、MCP 與開發規則來源。兩邊的符號連結必須維持一致，不能把秘密寫入共用檔。
- 對外契約變更要讓接收端真的拿到新版：
  - Connect P1 快照新增欄位或規則時，同一次發佈附帶提升 `ConnectDirectoryState.generation` 的 migration。
  - 發佈後到正式環境確認接收端已有新欄位，例如 Connect `directory_users`，不能只看測試通過（2026-12-02 passkeyKeyIds 事故）。
- 發佈前 `bun run check`、整合測試與 `deploy/k8s/check-*.mjs` 全綠；Flux 管理的資源改 infra repo，不直接 patch 叢集（會被還原）。
- 成員在工作區能做的每個動作都走 `/api/v1`，網頁與 API 呼叫同一個伺服器端服務（同樣的驗證、授權、稽核與通知），讓 `hsulab` CLI 能涵蓋。新增或改動這類 operation 時，同步讓 CLI 補上指令，或在 CLI 的涵蓋例外清單寫明理由（瀏覽器限定的 Passkey 流程、管理後台等）；CLI 的指令與能力以它發佈的 `docs/commands/manifest.json` 為唯一來源，頁面不手寫功能清單或版本號。
