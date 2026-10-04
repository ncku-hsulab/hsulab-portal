# HsuLab Portal（本機開發）

這是獨立於實驗室公開網站的帳號與應用入口。Dashboard 是 React/Vite 單頁應用；Node.js/TypeScript API 擁有帳號、session、角色與資料庫，Prisma schema 產生 client，Zod/OpenAPI 產生前端型別。Bun 只用於套件管理與任務執行；身份服務以 Node.js 執行。沒有密碼登入，也沒有 authentik。

**角色隔離已實作：**中央 `admin` 只管理 Portal；網站明確使用 `website:member`、`website:editor`、`website:admin`，OIDC 網站 client 只取得這三種角色。成員查詢另檢查網站管理權與有效中央 session。完整上線驗收仍見 RELEASE-READINESS.md。

## 啟動

使用本 repo 的 `mise.toml`（Node 24.20.0、Bun 1.3.14），保留 `bun.lock`。複製 `.env.example` 為 Git 忽略的 `.env.local`，設定本機專用資料庫密碼和至少 32 字元的 OTP secret；範例值不能用於正式部署。下列指令在 portal 根目錄執行：

```sh
mise trust
mise install
mise exec -- bun install --frozen-lockfile
docker compose --env-file .env.local up -d
mise exec -- bun run db:generate
mise exec -- bunx prisma migrate deploy
mise exec -- node --env-file=.env.local apps/api/src/scripts/bootstrap.ts your-username your-email@example.org '你的姓名'
mise exec -- bun run dev:api
```

請填真實管理員的 username、email 與姓名。預設 `bootstrap` 只允許空的使用者資料庫；主機管理者需補建管理員時，明確加上 `--add-admin`，例如 `bun run bootstrap --add-admin your-username your-email@example.org '你的姓名'`。預設模式的空庫判定、建立與稽核使用同一 Serializable 交易，兩個併發指令即使都讀到空庫，也只有一個能提交；失敗不會自動切換成補建模式。重複 username／email 會拒絕，不會合併帳號或替現有帳號升權。同時建立網站管理員時，在帳號參數前加 `--website-admin`（如 `bun run bootstrap --add-admin --website-admin your-username your-email@example.org '你的姓名'`）；先套用 migrations，此選項不會替其他 Portal admin 自動升權。新帳號仍須完成 email 驗證，指令不寄信、不偽造驗證狀態；每次成功建立均寫入稽核。此命令是需資料庫憑證的主機操作，沒有未登入的管理員建立 API。另開終端機啟動 Dashboard：

```sh
cd apps/dashboard
mise exec -- bun run dev --port 5174
```

開啟 [Portal](http://localhost:5174/)（請用 `localhost`，瀏覽器不允許在 `127.0.0.1` 等 IP 位址使用 Passkey）；一次性驗證碼只進入本機 [Mailpit](http://127.0.0.1:8025/)。管理操作使用有效登入 session 與 admin 角色，不強制註冊或重新驗證 Passkey；仍可在「帳號安全」自行註冊 Passkey 作為登入方式。公開網站另在 `http://localhost:5173/`；目前這台電腦的本機資料庫已放入一個啟用的網站 OIDC 應用與精確回跳設定，供兩系統登入測試。新建資料庫不會自動建立該應用。不要把本機示範帳號、郵件服務或 HTTP 設定暴露到外網。

正式寄信已選 Cloudflare Free，僅限逐一驗證的收件地址。`apps/mail-worker/` 保存 Worker；`bun run mail:check` 生成 binding 型別、檢查與打包，`bun run mail:dev` 啟動本機模擬，`bun run mail:deploy` 使用已授權的 Cloudflare CLI 身份部署。Portal 正式環境改設 `MAIL_WORKER_URL`／`MAIL_WORKER_TOKEN` 並移除 `SMTP_URL`；本機仍用 Mailpit。兩位指定管理員已完成 Cloudflare 地址驗證，正式投遞、durable outbox 與網站通知 worker 尚未驗收。完整命令、秘密與 Actions gate 見 [DEPLOYMENT.md](DEPLOYMENT.md#outgoing-mail--cloudflare-free-2026-10-02)。

## 驗證與契約

```sh
mise exec -- bun run typecheck
mise exec -- bun run lint
mise exec -- bun run test
mise exec -- bun run format:check
mise exec -- bun run openapi
cd apps/dashboard && mise exec -- bun run typecheck && mise exec -- bun run lint && mise exec -- bun run test && mise exec -- bun run build
```

API 的 `apps/api/openapi.json` 與 Dashboard 的 `src/api/schema.gen.ts` 是從 API 契約生成的；修改端點後重跑 `bun run openapi`，不要手改產物。`bun run typecheck` 會先以唯讀方式執行 `openapi:check`，產物過期時直接失敗。API 路徑以 `/api/v1` 版本化，Dashboard 透過同源代理呼叫。Prisma migration 是資料庫變更來源，不用 `db push` 跳過 migration。開發時改 schema 用 `prisma migrate dev --name <名稱>`；啟動已有環境用 `migrate deploy`。

## 已接通與尚未完成

應用目錄已分開 `directoryRoles`（入口可見）與 `roles`（SSO 允許登入）。管理員建立／編輯可分別設定；書籤只管理顯示，不保護目的網址。`listed=false` 或修改可見角色不會撤銷既有登入資格，OIDC／SAML／gateway 仍獨立檢查存取角色與帳號狀態。`20261002123000_application_directory_roles` 遷移將原有角色複製為可見規則，保留原登入規則；舊版建立 API 未提供 `directoryRoles` 時初始沿用 `roles`，後續更新兩者互不覆蓋。直接建立資料列的主機程式須明確配置兩組規則，不以缺少可見規則自動放行。收藏與最近使用依每個使用者保存，讀写均檢查當下目錄可見範圍。`directory-preferences.integration.ts` 的專用測試資料庫檢查已加入 CI，覆蓋角色分離、隱藏後仍可直達、可見但未授權拒絕、同源／輸入拒絕及個人狀態隔離。負責人方案仍待確認；私有 S3 圖示的本機實作已接通，主資料已於 2026-10-04 遷移到 K8s，NAS 保存加密副本。

應用詳情可上傳／替換／確認移除圖示。靜態 PNG／JPEG／WebP 限制 2 MiB／1600 萬像素，伺服器重編碼為 128×128 WebP 並移除中繼資料；拒絕 SVG／動畫。讀取端每次重查 session 與應用可見角色，沒有公開 S3 URL；管理員可預覽未啟用／隱藏應用。API 上傳使用原始 application/octet-stream 與 If-Match（目前 iconId 或 none），並發替換回 409，失敗保留舊圖示。每人 5／全站 20 次每分鐘以 DB 鎖協調，單一 API process 一次解碼一張。物件先記錄再上傳，未發布的物件 24 小時過期；替換／移除的舊物件立即排入清理，API 每分鐘最多處理 20 筆，以 5 分鐘租約重試，重啟不遺失記錄。`20261002150000_application_icons` 已套用本機／專用測試 DB；`application-icons.integration.ts` 在本機／CI 私有 RustFS 以獨立隨機 bucket 驗證上述行為及匿名 403，結束清除合成資料。NAS 設定與備份見 DEPLOYMENT.md。

管理員可編輯維護通知，成員在可見應用看到原因與可選替代入口。通知不改變 SSO 授權；停止新登入仍使用獨立的「停用」。`PATCH /api/v1/admin/apps/{id}` 的 `maintenance` 省略時保留、`null` 時清除，物件包含 1–500 字原因與可為 null 的替代 URL。網址沿用應用的 HTTPS／本機 HTTP 限制，拒絕帳密、query 與 fragment。`20261002133000_application_maintenance` 已套用本機及專用測試 DB，正式資料庫已隨 v0.1.2 套用；前後端契約均已生成。既有整合檢查涵蓋通知保存／清除、非管理員／跨來源拒絕、不安全網址、其他編輯不覆蓋通知及 DB 約束。

本機已接通 email code、Passkey 登入／註冊、session、角色保護、帳號建立／停用／角色更新、應用目錄、稽核與書籤。OIDC provider 的本機合成 client 已通過 Authorization Code + PKCE、簽署 ID Token 及 UserInfo 端到端測試；已登錄的自家 OIDC 應用在中央 session 有效且具應用角色時，登入與同意在伺服器端一步完成並直接導回，不顯示確認頁（使用者已確認此行為）；未登入時先到 Portal 登入再直接回到應用。已完成或過期的 interaction 顯示中文說明頁與回到單一入口的連結。機密 client（`grant_types` 含 `refresh_token`）可取得 refresh token（30 天、不輪替）；每個 grant 綁定核准它的中央 session，refresh、UserInfo 與 token 交換都會重新檢查該 session 未撤銷未過期、帳號啟用且仍有應用角色，因此中央登出或撤銷會讓已發出的 token 失效。中央 session 改為 30 天（`SESSION_SECONDS`）。修改 `.env.local` 後須完整重啟 `dev:api`（`--watch` 不會重新讀取 env 檔）。可重跑的檢查在 `apps/api/test/oidc-flow.integration.ts`，要求容器中先建立全新的 `portal_role_flow_test` database 並套用 migrations，且只接受 `127.0.0.1:55432` 的資料庫。中央 session 撤銷後，即使瀏覽器保留 OIDC cookie，新的授權流程也會回到登入，不再核發新的 code；已核發 token 與第三方應用 session 的撤銷時限仍未驗收。SAML IdP 與 Traefik ForwardAuth 有協定測試，但尚未接兩個實際 SP 或 Traefik。Gateway 的一次性 code 綁定核發時的中央 session，交換前重新檢查 session、帳號與應用角色；舊版未綁定的 code 拒絕交換。應用 cookie 的到期不超過中央 session，之後每次 ForwardAuth 請求仍在本地資料庫核對 session 撤銷、帳號狀態與角色；不向外部供應商查詢。舊版不帶 session ID 的應用 cookie 不再放行。這只涵蓋經過 Gateway 的新請求，實際 Traefik 部署、持續連線與其他應用自身 session 的 60 秒撤銷目標仍未驗收。預設不配置正式密鑰、SP、client 或代理，不能宣稱外部互通驗收。OIDC/SAML 正式使用時必須讓 Dashboard 與 IdP 共用同一主機名稱，因為 session cookie 是 host-only；原點可由反向代理分流。SAML 單一登出尚未實作。

OIDC 單次使用紀錄以 PostgreSQL 條件更新原子消耗，檢查更新筆數與到期時間；已消耗、已到期或不存在時回應協定 `invalid_grant`，不能因並行請求讀到同一份紀錄就重複核發。`oidc-flow.integration.ts` 已驗證兩個真實 HTTP 授權碼交換只成功一次、錯誤 PKCE 不消耗代碼及重放拒絕；`mise exec -- node apps/api/test/oidc-adapter.integration.ts` 另驗證共用 adapter 的併發消耗、kind 隔離與讀取後到期。兩項均使用空的隔離 `portal_role_flow_test` 並納入 CI。此修正不代表 refresh token 已啟用輪替；該政策仍待確認。

OIDC 與 API 共用實際 socket peer 白名單。`TRUST_PROXY=true` 仍須符合 `TRUSTED_PROXY_IPS`：未符合者的 forwarded 標頭在進入協定庫前移除，不能偽造 HTTPS／hostname／訪客 IP；符合者將合法 `CF-Connecting-IP` 寫為協定庫讀取的單一 XFF，未提供 CF header 的本機代理只取 XFF 最後一跳，CF header 非法時不退回任意 XFF。`oidc.test.ts` 透過真實 HTTP／Koa 驗證 IPv4、IPv6、來源／協定／hostname 與非法 header；這不取代正式 Cloudflare Tunnel 的端到端驗收。

帳號安全頁可經 `GET /api/v1/me/passkeys` 查看本人的 Passkey 裝置類型、建立與最近使用時間；不回傳 WebAuthn credential ID、公鑰或計數器。未登入拒絕存取，回應禁止快取。`POST /api/v1/me/passkeys/{id}/revoke` 須在五分鐘內重新登入，只撤銷本人指定的憑證，並記錄稽核；它不會清除已建立的 session 或裝置儲存的 Passkey，須另行撤銷登入紀錄／在裝置移除。

解除 Passkey／第三方登入時，若沒有已驗證的信箱，必須保留另一把 Passkey 或已配置供應商的綁定；TOTP／復原碼不算主要登入方式。最後一種可用登入方式回應 403 `last_sign_in_method`，不存在或他人的憑證仍回應 404。已停用供應商的綁定可清除，但不算其他憑證的備援。兩個解除端點共用 PostgreSQL 帳號 row lock，刪除與成功稽核同交易。檢查：`mise exec -- node apps/api/test/sign-in-removal.integration.ts`，使用空的隔離 `portal_role_flow_test`；涵蓋跨帳號、未驗證信箱、供應商配置、第二因素排除、稽核失敗回滾及跨類型／同類型併發。信箱更新與管理員復原仍待完成。

帳號安全頁可列出本人的有效 session、逐筆撤銷或撤銷全部；`GET /api/v1/me/sessions` 只提供登入方式、建立／到期時間與目前登入標記，不推測裝置名稱或 IP。`POST /api/v1/me/sessions/{id}/revoke` 只接受本人 session，`POST /api/v1/me/sessions/revoke-all` 只處理本人帳號；兩者都寫入稽核。撤銷目前或全部 session 會清除 cookie 並回登入頁。隔離資料庫檢查：`node --env-file=.env.local apps/api/test/session-flow.integration.ts`。裝置辨識仍未實作。

稽核紀錄管理頁目前每頁顯示 50 筆，可用游標逐頁往回查看；API 保留 `AuditEvent[]` 回應契約，最多回傳 51 筆供介面判斷是否有下一頁。只有有效 admin session 可讀，回應禁止快取。隔離資料庫驗證指令：`node --env-file=.env.local apps/api/test/audit-flow.integration.ts`；測試會刪除自己建立的帳號及事件。稽核查閱不是備份或不可竄改封存，正式保留期限與異地保存仍待規劃。

Email code 的資料庫交易檢查可用 `mise exec -- node apps/api/test/email-flow.integration.ts` 重跑；須先在本機 `127.0.0.1:55432` 建立 `portal_email_flow_test` database 並套用 migrations。測試會建立並清除專用帳號，驗證 session 寫入失敗回滾、成功後不能重放、並發冷卻及寄信失敗仍計入每日上限。明確拒絕／429 會使該碼失效，接受結果不明保留原本 10 分鐘期限；稽核區分 unknown／failure，且新碼消耗後不能退回舊碼。此檢查已納入 CI；完整 durable outbox／重試仍待完成。

驗證器（TOTP）與復原碼：在「帳號安全 → 驗證器與復原碼」設定。啟用後，電子郵件與 GitHub／Discord 登入需再輸入驗證器代碼或一組復原碼；Passkey 登入不需要（已含裝置與使用者驗證）。第二步 5 分鐘內有效、最多 5 次嘗試；每個 30 秒代碼只能用一次；10 組復原碼以伺服器密鑰做 HMAC 後保存、各用一次。TOTP 種子以 `MFA_ENCRYPTION_KEY`（32 bytes，base64）AES-GCM 加密；未設定時無法啟用驗證器。管理員可在帳號面板重設某人的驗證器（需填原因），會移除驗證器與復原碼、登出其所有裝置並記入稽核；只有已驗證地址才寄通知信，未驗證地址不寄。登入紀錄保存瀏覽器／系統（User-Agent）與 IP；`TRUST_PROXY=true` 且 socket peer 在 `TRUSTED_PROXY_IPS` 白名單時，優先取合法 `CF-Connecting-IP`；本機代理可用 `X-Forwarded-For` 最後一跳，IP 的保存期限尚待決定。流程檢查：`node --env-file=.env.local apps/api/test/mfa-flow.integration.ts`。

GitHub／Discord：在「安全」頁連結後可用來登入；只以供應商的穩定 ID 對應，不依 email 合併，未連結的帳號不能登入也不會自動建立帳號。連結與解除綁定需近期登入（5 分鐘內）；OAuth 回跳完成綁定時再次核對，state 單次使用、10 分鐘到期、以 PKCE 與瀏覽器 cookie 綁定。啟用方式：在 GitHub（OAuth App）與 Discord（Developer Portal → OAuth2）各自建立應用，回呼網址設為 `http://localhost:5174/api/v1/auth/oauth/github/callback` 與 `…/discord/callback`（正式環境換成入口網域），再把 `GITHUB_CLIENT_ID`／`GITHUB_CLIENT_SECRET`、`DISCORD_CLIENT_ID`／`DISCORD_CLIENT_SECRET` 寫入 `.env.local` 並重啟 `dev:api`；未設定的供應商不顯示登入按鈕。GitHub 不要求任何 scope（只讀公開資料），Discord 只要求 `identify`。流程檢查：`node --env-file=.env.local apps/api/test/oauth-flow.integration.ts`（同一隔離測試資料庫，以假供應商驗證連結、登入、重放、偽造 state、重複連結、停用帳號與解除連結；不取代對真實 GitHub／Discord 的驗收）。

Passkey 登入／註冊的交易檢查可用 `node --env-file=.env.local apps/api/test/passkey-flow.integration.ts` 在 `portal_role_flow_test` 重跑（須先套用 migrations 且 User 表為空），涵蓋過期登入無法完成註冊且不消耗挑戰、寫入失敗回滾、挑戰重放、認證器計數器衝突、並發發出 challenge 時的每分鐘上限，以及撤銷時的帳號隔離與稽核；測試會清理自己新增的 challenge。這不取代真實瀏覽器與認證器的 WebAuthn 互通驗收。

SAML 登入要求的消耗與成功稽核也使用同一筆交易。`node --env-file=.env.local apps/api/test/saml-flow.integration.ts` 在空的 `portal_role_flow_test`（先套用 migrations）注入 PostgreSQL 稽核寫入失敗，驗證要求未消耗且沒有送出 assertion、重試後簽署回應可驗證，以及重放／併發只成功一次；已加入 CI。協定測試另拒絕已簽署但過期、異常時間、未登錄 ACS 或錯誤 destination 的要求。這些合成 SP 檢查不取代兩個實際 SP 的互通／登出驗收，SAML SLO 仍未實作。

管理員並行建立帳號／應用的唯一鍵與 409 回應可用 `node --env-file=.env.local apps/api/test/admin-create.integration.ts` 在同一隔離測試資料庫檢查；成功操作各留一筆稽核，私人 API 回應禁止快取。

兩位僅存的管理員同時停用自己的交易驗證可用 `node --env-file=.env.local apps/api/test/last-admin.integration.ts` 重跑；它要求隔離測試資料庫起初沒有其他有效管理員，驗證僅一筆停用成功、另一筆回 409，並保留一位有效管理員。PostgreSQL adapter 的交易寫入衝突與 Prisma `P2034` 都按既有端點語意處理，不回傳未處理的 500。CI 的 `operator-admin.integration.ts` 另驗證 PENDING 不是可接受的管理更新、待啟用管理員不算有效備援、最後有效管理員不能停用或降權，以及第二位驗證啟用後可停用／恢復第一位；角色／狀態更新會撤銷 session 並留稽核。

MFA 的因素消耗、challenge、session 與成功稽核使用同一筆交易；session 寫入失敗不會白白消耗 TOTP 或復原碼，同一 challenge 的併發請求只建立一個 session 並消耗一個因素。上述 `mfa-flow.integration.ts` 使用空的 `portal_role_flow_test`（先套用 migrations），注入實際 PostgreSQL 寫入失敗並檢查回滾、重試與併發；已加入 CI。管理員重設後的受限重新註冊狀態仍未實作，現有 linked GitHub 登入可直接取得新 session，這仍是正式發佈阻擋項。

GitHub／Discord 綁定與 TOTP／復原碼已有上述本機實作，真實供應商及認證器仍須驗收。S3 圖示的 NAS 驗收、Cloudflare／GitHub 同步、infra 設定發布、服務間撤銷事件、正式郵件與備份／恢復仍未完成。Dashboard 對尚未接通的地方顯示狀態，不提供假資料。正式啟用前需真實 OIDC client、至少兩個 SAML SP、Traefik 整合、威脅分析與獨立安全測試；不能僅憑目前測試就部署。完整工作順序與寄信前置條件見 [RELEASE-READINESS.md](RELEASE-READINESS.md)。

管理介面另有「反向代理路由草稿」：伺服器只接受環境檔明列的網域尾碼與私有 IPv4 上游，依有效管理員 session 讀寫，提供草稿版本衝突保護及本地語意差異預覽。它**不會**探測或變更 DNS、TLS、Traefik 或實際上游，也沒有發布功能。未配置 `ROUTE_PLANNER_SUFFIXES` 及 `ROUTE_PLANNER_UPSTREAMS_JSON` 時禁止建立草稿；此功能不是 infra 管理的完成驗收。

`bun audit` 目前仍有 `deepmerge-ts@7.1.5` 與 `mysql2@3.15.3` 警示，來自 Prisma CLI／設定工具的間接開發依賴；應用程式使用 PostgreSQL，未將它們引入 API 執行路徑。這不等於風險已消除；升級 Prisma 或上游修復後須重跑稽核，正式交付前要把剩餘警示逐一關閉或完成安全審核。

GitHub 私有 repo 與 CI/CD 依 2026-09-30 核定方向建立；NAS／Cloudflare 的實際安裝狀態見 DEPLOYMENT.md，不能以部署檔案存在當作已上線。

## 正式 K8s 發佈

私有 repo：`ncku-hsulab/hsulab-protal`。`bun run check` 同時檢查 API 與 Dashboard；`bun run build` 建置 Dashboard。乾淨且已推送的 checkout 用 `./release.sh v0.1.1` 發佈新版本（可先加 `--dry-run`）；指令要求同一 commit 的最新 main push CI 已通過，不重跑本機安裝／全套檢查／建置。Actions 驗證 release、推送 GHCR immutable digest，再由 GitHub hosted runner 經受限 NAS SSH bridge 呼叫 K8s 停寫、備份回 NAS、migrate 與更新。安裝、私密設定、Traefik／Tunnel、受限 SSH 與復原流程見 [DEPLOYMENT.md](DEPLOYMENT.md)。

`bun run check` 也執行原生 `bun audit`，漏洞或查詢失敗會阻止 CI／release。兩個 repo 保留 Prisma 7.10.0，暫以 Bun overrides 固定工具鏈的 `deepmerge-ts` 8.0.2／`mysql2` 3.23.1；Prisma 上游帶入修補版本後再移除 overrides。依賴稽核及完整安全驗收的區別見 [RELEASE-READINESS.md](RELEASE-READINESS.md)。
