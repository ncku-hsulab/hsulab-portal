# HsuLab Portal／Web 資安審查總結（2026-11-28）

- 審查版本：Portal main `07e50f28f5a6bf08bdf190fb5f4675da2e9ac502`、Web main `f53156cb99117aeedbd352085a7347c94efe5b9d`（與前一輪相同，`git fetch` 確認 main 沒有新 commit）。
- 方式：唯讀靜態分析、依賴比對與官方公告查證。沒有改 code、沒有開 PR、沒有對正式站送流量。
- GitHub 只做唯讀查詢：列出 branch 和 tag，以及前一輪已做的 protection／rulesets 查詢。
- 細節報告在同目錄，每項都列出嚴重度、可信度、行號、前提、路徑、影響、既有控制、修法與 regression test：
  - `portal-auth.md`
  - `portal-rce.md`
  - `web-authz.md`
  - `web-rce.md`
  - `supply-chain.md`
- 本文件只做彙整與排序。主代理已重新讀過標 ✔ 的項目所引用的原始碼。

## 結論

**沒有確認的 RCE。** 公開 HTTP 入口找不到能直接執行任意程式碼的路徑。最接近 RCE、最該先處理的有三條：

1. **部署供應鏈（最高）**
   - Flux 追蹤可變的 `stable` OCI tag，而且沒有簽章驗證。
   - repo 沒有 branch／tag 保護（API 回 403「需升級方案」）。
   - 結果：任何有 repo write 或 `packages:write` 的人，都能繞過 CI、verify 和 `production` environment，直接把任意映像送上正式環境。
   - 這等於「有寫入權者對正式環境的 RCE」。
   - 舊的 NAS self-hosted runner 掛載了 `docker.sock`，如果還在註冊，任何 writer 都能取得 NAS root。
2. **Portal SAML → xmllint（未登入可達的原生 parser）**
   - DTD／ENTITY 黑名單是對 UTF-8 解碼後的字串做 regex，用 UTF-16 內容就能繞過。xmllint 會解析 DTD，在 `--nonet` 下仍會開啟 `file://` 外部實體。
   - 子程序繼承了整個 `process.env`，而且沒有並行上限。
   - 目前輸出全部丟棄，沒有外洩通道。風險在於把 libxml2 的 DTD／實體解析面直接開放給網際網路；libxml2 的實際 CVE 狀態待查。
3. **Web Bun 1.3.14 Brotli（CVE-2026-111497／GHSA-663w-cv8g-jj2p，已從 oven-sh/bun 官方 advisory 查證）**
   - 版本受影響：是。
   - 有可達的解碼入口：是，伺服器端 `fetch()` 會自動解 `br`。
   - 未登入外部使用者可控制輸入：**未發現**。目的地都是固定主機或環境變數，走 https，並且設了 `redirect:"error"`。
   - 修法成本低，應立即升級。

另外，萬一 Portal API 程序被攻破，影響範圍接近全面淪陷：`envFrom` 整份 `portal-runtime`，包含 IdP 簽章金鑰、NAS **管理員**帳密、GitHub App 私鑰，egress 也允許連 NAS。這不是入口，但會把任何 Portal 的程式碼漏洞放大成全基礎設施事件。

**前一輪 5 項：全部仍成立，沒有被推翻；第 1 項只部分成立。**

## 分類總表

✔ = 主代理已親自讀過所引用的原始碼。

### 程式碼已確認

| # | 嚴重度 | 可信度 | 項目 | 位置 |
|---|---|---|---|---|
| S1 ✔ | 高 | 高 | Flux 追 `stable` tag、無 `verify`；receiver 只驗格式，無簽章、無降版檢查 | portal `deploy/k8s/flux.mjs:30-39`、`poll-release.sh`、`receive-release.sh` |
| S2 ✔ | 中 | 高 | **[前輪 #2 確認]** Web `image` job 用未限定 ref。checkout v4.4.0 `ref-helper.ts:52-63` 會優先取同名 branch。Portal 各 job 都已用 `refs/tags/`。目前沒有同名 branch，屬於潛在風險 | web `.github/workflows/release.yml:74`（:51、:119 有 `refs/tags/`） |
| S3 | 中 | 高 | 兩個 repo 的每個 job 各自重新解析 tag，沒有傳遞 verify 得到的 SHA。tag 在 job 之間被改或 re-run 時，可能建置未經驗證的 commit；recovery 沿用可變的 `:VERSION` tag 取 digest | 兩個 repo 的 `release.yml` |
| P1 ✔ | 中（接近 RCE 面） | 高 | SAML 黑名單可用 UTF-16 繞過。未登入者打 `GET /sso/<slug>`，samlify 會先跑 `isValidXml` 再驗簽 | portal `apps/api/src/idp/saml.ts:165-170`、`saml-validator.ts:13-31`、samlify 2.13.1 `flow.js:119-155` |
| P2 ✔ | 中 | 高 | xmllint／openssl 子程序沒傳 `env`，繼承 `DATABASE_URL`、SAML 私鑰等秘密 | portal `saml-validator.ts:16`、`application-sso/settings.ts:173` |
| P3 ✔ | 中 | 高 | SAML 每個請求 spawn 一個 xmllint（逾時 3 秒），沒有並行上限也沒有限流 → 未登入 DoS | 同上；`server.ts:50` |
| P4 ✔ | 中 | 高 | 收信 HTML 轉文字使用二次方 regex，外部寄件人可阻塞 API event loop，連帶影響 OIDC／SAML 登入 | portal `features/mailbox/storage.ts:30-34` |
| P5 | 中 | 高 | **[前輪 #5 確認]** 公開寄碼與登入後重驗共用每日 10 次額度（DB 計數，跨 replica 一致），程式碼與 Traefik 都沒有來源級限流。對 verify 輸錯 5 次也會燒掉最新一組碼。約 15 個請求就能鎖住受害者 24 小時的 email 登入與重驗，可每天重複 | portal `features/auth/routes.ts:29-45`、`email-code.ts:26-57,102` |
| P6 ✔ | 中 | 中高 | 重驗的 TOTP／recovery code 失敗次數在嘗試前計數、失敗後才寫入，並行請求可繞過「15 分鐘 5 次」。需先取得 session cookie | portal `account/reauth-routes.ts:325-352` |
| P7 | 中（隱私） | 高 | OIDC 對所有 client 都不顯示同意頁，包括成員自建的 client；閘道對成員自有路由用 GET 就簽發 code → 成員只要讓別人點一個連結，就能收集對方的 email、姓名、帳號 | portal `idp/oidc.ts:449-509`、`gateway/gateway.ts:247-304` |
| P8 ✔ | 低 | 高 | **[前輪 #1 部分確認]** 換址與簽發之間有競態：`issueEmailCode` 的 Serializable 交易只涵蓋 challenge 表，沒有重讀或鎖 User，仍寄到舊址，而且這組碼不在換址的作廢範圍內。換址與驗證之間已由原子 consume 加上在 User 鎖下撤 session 阻斷。換址時沒有清除待完成的 MfaChallenge（需攻擊者另持第二因素）。管理員換址會作廢碼與 session，但有相同的競態與 MFA 缺口。verify 與換址的加鎖順序相反，可能 deadlock 回 500 | portal `auth/routes.ts:38`、`email-code.ts:26-57`、`account/email-change.ts:275-311` |
| P9 | 低~中 | 高 | 已啟用 TOTP 的帳號，只用 email 碼就能完成重驗並停用 TOTP，與 REQUIREMENTS §3.3 不一致。登入碼與重驗碼共表、沒有 purpose 欄位，可以互用 | portal `reauth-routes.ts:269-304` |
| P10 | 低~中 | 高 | PAT 可設為永不到期，在「登出所有裝置」、換址、MFA 重設後仍然有效 | portal `access-tokens/routes.ts:150-170` |
| W1 ✔ | 中偏高 | 高 | **[前輪 #3 確認]** ICS 只用 token hash 查詢。Portal 停權、撤除網站角色、Web 解除綁定都**永久不失效**；本人換發後伺服器立即失效（用戶端快取 ≤5 分鐘）。停權者無法自行撤銷，管理員也沒有撤銷他人 feed 的操作 | web `booking/server/calendar-feed.server.ts:77-84` |
| W2 ✔ | 中 | 高 | **[前輪 #4 確認]** UserInfo 被拒時先清 session 再 return，排在 email／notifyLevel 同步之前；而 Portal 換址會撤其他 session，所以 Web 永遠不會同步到新址。寄送時不檢查新鮮度、綁定或中央狀態。會議標題、時間、地點、發起人、連結會無期限寄到舊址 | web `auth/server/identity.server.ts:335-371`、`notifications/server/delivery.server.ts` |
| W3 | 中 | 高 | Web Push 訂閱在登出、停權、解綁後都保留；同一台瀏覽器換人登入時，前一人的訂閱仍留著。action token 在約 24 小時內可接受或婉拒邀約，且不檢查中央狀態。停權的管理員仍會收管理員通知約 30 天 | web `admin-recipients.server.ts:40` 等，見 web-authz A4 |
| W4 | 中 | 高 | 解綁或改綁不清推播裝置、ICS 與 action token；P 改綁給 Q 後，P 的裝置和 ICS 網址會持續拿到 Q 的資料 | web `member-account-merge.server.ts:270-281` |
| W5 ✔ | 中 | 高 | 成員可以用他人文章的 slug 建立「翻譯」：create 不檢查翻譯群組的 `canEditPost`。之後改自己那篇的 slug，會連帶改掉受害者已發布文章的 slug（`renamed` 沒有逐筆授權） | web `content/server/content-admin.functions.ts:611-667,862-867` |
| W6 ✔ | 中（縱深） | 高 | 照片與分享圖先跑沒有像素上限的 `sharp(input).metadata()`，之後才套格式白名單 → 成員上傳的 SVG／TIFF 會進 librsvg／libtiff。沒有 timeout，也沒有並行限制 | web `media.server.ts:68-70`、`site-seo.server.ts:44` |
| W7 | 低~中 | 高 | `Bun.serve` 沒設 `maxRequestBodySize`（預設 128MB），multipart 在授權前就整份解析 → 未登入者可消耗記憶體 | web `deploy/server.mjs`、upload functions |
| W8 ✔ | 低 | 高 | `/login?returnTo=/\evil.example` 開放重導（只擋 `//`，沒擋 `/\`） | web `src/routes/login.tsx:5-9` |
| W9 | 低 | 高 | `act` 端點用可偽造的 `X-Forwarded-For` 做限流；事件 URL 用 `z.url()`，會接受 `javascript:`／`data:`（React 19 會擋 `javascript:`） | web `notifications/.../act.ts:29-36`、`booking.functions.ts:33,117` |
| B1 ✔ | 高（影響放大） | 高 | Portal `api` 以 `envFrom` 取得整份 `portal-runtime`：IdP／MFA／gateway 金鑰、NAS 管理員帳密、GitHub App 私鑰。egress 可連 NAS `10.70.0.46:5001` | portal `deploy/k8s/render.mjs:388`、`docs/NAS-DSM.md:7` |
| B2 | 中 | 高 | 應用程式的 DB 帳號就是 PostgreSQL superuser（`COPY … PROGRAM` 可在 DB 容器內執行指令） | portal `render.mjs:167` |
| B3 | 中 | 高 | Pod 缺 `readOnlyRootFilesystem`、`runAsNonRoot`、seccomp（Web、Portal api）；dashboard nginx 以 root 執行；`hsulab-release.service` 以 root 執行並持 cluster-admin，唯一信任的輸入就是 S1 沒簽章的 metadata | `supply-chain.md` B2-B7 |
| X1 | 低 | 高 | 正式映像內含 devDependencies；base image 大多只釘 tag | portal `Dockerfile:9` |

### 依賴版本受影響，入口待驗證

| # | 嚴重度 | 項目 |
|---|---|---|
| D1 ✔ | 中（升級優先） | Bun 1.3.14 受 CVE-2026-111497 影響（修補版 1.4.4）。解碼入口是 Web 伺服器端 fetch：OIDC discovery／token／userinfo／目錄、Crossref、郵件 Worker、Umami、Search Console。沒有使用者可控的 URL。要利用，需先攻破 Portal 或上述第三方，或在 TLS 上做 MITM。repo 沒有 `node_modules`，第三方套件是否內部呼叫 brotli 待在映像內 grep |
| D2 | 待查 | Portal 由 Node 24.20.0 執行。新聞稱 Node 也受同類 Brotli 問題影響、修補於 24.22.1，**未經 Node 官方公告查證**；fetch 目的地也都由環境變數決定 |
| D3 | 待查 | Portal 映像用 bookworm-slim 加未釘版的 `libxml2-utils`（推定 2.9.14）。Debian security tracker 被 proxy 擋住，CVE 狀態未查。可達性：P1 讓 DTD 解析可達；XSD 沒有 key/keyref，IDC 類 CVE 可能碰不到 |

### 正式設定待查

- **GitHub 設定：**
  - 方案。
  - write collaborator 名單。
  - `production` environment 的 reviewers、deployment branches 與 secret 範圍。`CLOUDFLARE_MAIL_API_TOKEN` 若是 repo secret，任何 writer 都能從 branch workflow 讀出。
  - GHCR 各 package 的 Actions 存取與 write 權限。
  - Actions 允許清單與預設 token 權限。
  - **self-hosted runner 清單是否為空**（NAS runner）。
  - admin team 對 repo 的權限。
- **Cloudflare：** 寄碼與 SAML 路徑的 WAF／rate limit 規則。
- **K3s：** NetworkPolicy 是否真的生效、套用的內容是否與 `render.mjs` 一致、預設 seccomp。Portal 用 pod CIDR 判斷可信 proxy，也依賴 netpol 生效。
- **Traefik／NAS：** CSP `script-src` 目前只是 Report-Only；NAS 路由只有 nosniff。需確認邊界 access log 不記錄 ICS token 路徑。
- **閘道：** 正式環境核准的 upstream CIDR 是否涵蓋 PVE `10.70.1.10`、NAS；是否有「預設公開、子路徑較嚴」的路由（會被大小寫或 `;` 繞過）。

### 已排除（阻斷程式碼見細節報告）

- sharp CVE-2026-96889：兩個 lock 都是 0.35.5，內附 librsvg 2.63.2。Portal 圖示在呼叫 sharp 前先比對 magic bytes。
- Raw SQL：唯一的 `$executeRawUnsafe` 用常數表名，值有參數綁定。
- 靜態檔案路徑穿越（`%00` 只會回 500）；eval／動態 import／使用者可控的檔案路徑。
- OpenSSL 呼叫：固定腳本，slug 走 `"$1"`，且受 regex 限制。私鑰走 stdin，有逾時。
- 收信 HTML 呈現：DOMPurify 3.4.17、iframe 沒有 allow-scripts、CSP 第二層。
- CMS／JSON-LD／email 的 HTML 注入。
- SSRF：Web Push 有 host allowlist，其他 fetch 目的地都來自部署設定。
- CSRF（Portal 的 Origin 檢查、TanStack server function）。
- OIDC：PKCE、state、nonce、redirect_uri、code 重用、audience。
- forward-auth header 偽造；IDOR（session、token、通知、信件、預約、照片）；成員自編資料的欄位升權；草稿經搜尋或 sitemap 外洩。
- Portal 角色自我授予或升權：沒有無 admin 就取得 admin 的路徑。
- workflow script injection、`pull_request_target`、第三方 action 未用 SHA 釘選。
- `bun audit` 與 GitHub Advisory 比對：Portal lock 659 個套件 0 命中。

## 建議修補順序

**P0：設定面，不需改 code，今天就能做**
1. 確認或移除 NAS self-hosted runner；盤點 repo write 與 GHCR `packages:write` 的持有者。
2. 確認 `production` environment 與 secrets 的範圍。如果方案不支援保護規則，先把高價值 secret 移出 repo secret。

**P1：一週內**

3. Web `release.yml:74` 改用 `refs/tags/`。所有 job 改用 verify 輸出的 SHA（checkout `ref: <sha>`），並在 build 前比對 `git rev-parse HEAD`。
4. 發佈端簽章（cosign），Flux 的 `OCIRepository.spec.verify` 與 receiver 端驗證，並禁止降版。改為依 digest 部署。
5. SAML 防護：
   - 在 Buffer 層級拒絕 NUL、BOM、非 UTF-8 與 `<!`。
   - redirect binding 先驗 octet-string 簽章，通過後才交給 samlify 和 xmllint 解析。
   - xmllint 只傳最小 `env`（`PATH`），用 semaphore 限制並行數，加上 IP 限流。
   - openssl 同樣只傳最小 `env`。
6. Bun 升到 ≥1.4.4 並重建兩個映像；Web 升級前可先在 fetch 加 `decompress:false`。查證 Node 官方公告後再決定 Portal 的 Node 版本。
7. 收信 regex 改成線性的 `indexOf` 掃描，並降低上限或移到 worker thread。

**P2：兩週內**

8. Web 撤銷：
   - 在 UserInfo 401 和 `invalid_grant` 分支寫入 `identityRevokedAt`，清除 email 與等級快照。
   - feed、寄送、推播、action token 都要求「綁定有效，且 `identityObservedAt` 在門檻內」。
   - 解綁、改綁、登出時刪除推播裝置與 feed。
   - 提供管理員撤銷他人 feed 的操作。
9. Web 文章 slug：create 遇到既有群組時要求 `canEditPost`（或只允許從原文 UI 建立翻譯）；改名時逐筆檢查授權。
10. Portal 寄碼：
    - 拆開登入與重驗的額度（加 `purpose` 欄位）；登入碼加來源級限流；verify 失敗不燒最新的碼，改計帳號與來源。
    - 統一寄碼時間，避免帳號枚舉。
11. Portal 重驗失敗計數：改在交易內以 advisory lock 或 `SELECT … FOR UPDATE` 鎖住 TOTP 列後再計數與嘗試。
12. Portal 換址：
    - `issueEmailCode` 在交易內 `SELECT email FROM "User" … FOR SHARE`，寄到鎖下讀到的地址。
    - challenge 新增可為 null 的 `email` 欄位，verify 時比對目前地址。既有 row 壽命只有 10 分鐘，部署後直接拒絕 null 即可，不需資料遷移。
    - 換址時清除 MfaChallenge。
    - 統一加鎖順序：先 User，後 challenge。

**P3：一個月內，縮小影響範圍與縱深防禦**

13. 拆分 `portal-runtime`：NAS 管理與 GitHub App 改由獨立 worker 持有；recovery 私鑰離線保存；限縮 egress。
14. DB 改用非 superuser 的應用角色；所有 Pod 加上 RO rootfs、non-root、seccomp `RuntimeDefault`、drop ALL；receiver 加 systemd hardening 並降權。
15. 其他縱深與小修：
    - Web sharp：先比對 magic bytes，用 `sharp.block` 封鎖 svg／tiff／pdf，加 `limitInputPixels`、`.timeout()` 與並行限制。
    - `maxRequestBodySize`。
    - CSP 改為強制。
    - `/login` 改用共用的 `safeReturnPath`；`act` 改用 `request.ip`；事件 URL 只限 http/https。
    - PAT 設上限期限，在登出所有裝置與 MFA 重設時一併撤銷。
    - 映像移除 devDependencies，base image 改用 digest 釘選，CI 加映像掃描（含 libxml2）。

## 建議的 regression tests（摘要；完整版見各細節報告）

- **SAML：**
  - UTF-16LE／UTF-16BE／含 BOM、帶 `<!DOCTYPE` 的 SAMLRequest 必須在 spawn 前被拒（斷言 spawn 沒有被呼叫）。
  - 未簽章或簽章錯誤的 redirect 請求不得進入 xmllint。
  - spawn 的 `env` 不含 `DATABASE_URL`；第 N+1 個並行請求回 429 或 503。
- **mailbox：** 500k 字元的 `<!--` 或 `<head` 未閉合輸入在 100ms 內完成。
- **寄碼與重驗：**
  - 公開寄碼 10 次後，已登入的重驗仍能寄碼。
  - 並行 10 個錯誤 TOTP 重驗，只有 ≤5 個進到驗證。
  - 換址交易與 `issueEmailCode` 交錯（以注入的 barrier 控制）時，碼不寄到舊址，或舊碼驗證失敗。
  - 換址後待完成的 MFA challenge 失效。
- **Web 撤銷：**
  - UserInfo 401 後：ICS 回 404，寄送略過該成員，推播訂閱被刪除，action token 被拒。
  - 解綁或改綁後，舊的 feed 與裝置失效。
- **Web 文章：** 成員 A 以成員 B 的 slug 建立翻譯被拒；改名不會動到無權編輯的文章。
- **照片：** SVG、TIFF 上傳在 sharp 解碼前被拒（mock sharp 斷言沒有被呼叫）。
- **`/login`：** `returnTo=/\evil.example` 被正規化為 `/workspace`。
- **CI：**
  - 以 workflow lint 檢查所有 `actions/checkout` 的 `ref` 都是 SHA 或以 `refs/tags/` 開頭。
  - render 測試斷言 `OCIRepository` 有 `verify`，每個容器都有 `securityContext`，`api` 不用整份 `envFrom`。
  - 斷言 Dockerfile 的 Bun 版本 ≥1.4.4。

## 需要你決定的取捨

1. **GitHub 方案：** 升級到能用 branch／tag 保護與 environment reviewers 的方案，還是不升級、只靠「簽章加 Flux 驗證」並把 secret 移出 Actions？建議兩者都做；只能選一個時，先做簽章。
2. **SAML redirect 先驗簽：** 這會要求所有 SP 對 AuthnRequest 簽章，未簽章的 SP 會無法登入。另一條路是保留現行流程，但做 Buffer 層級的拒絕並改用純 JS 解析器取代 xmllint。需要確認目前各 SP 是否都簽章。
3. **重驗政策：** 已啟用 TOTP 的帳號，是否允許只用 email 碼重驗？程式碼註解引用的 2026-11-26 核准不在 REQUIREMENTS，與 §3.3 衝突。
4. **OIDC 同意頁：** 成員自建的 OIDC／閘道應用是否要求首次同意頁（或限制可取得的 claims）？
5. **ICS 生命週期：** 要不要加固定期限（例如 180 天需重新產生），還是只綁定身分狀態？撤銷時是否通知本人？
6. **撤銷新鮮度門檻：** Web 的寄送、推播、feed 對「最後一次成功觀察到 Portal 身分」的時間要求多短，例如 7 天或 30 天？太短，不常登入的成員會收不到通知；太長，撤銷會延後生效。另一個選項是由 Portal 主動推撤銷事件（REQUIREMENTS 已要求中央撤銷，但目前沒有實作）。
7. **管理員模型：** 目前所有管理員權限相同，而且敏感操作不需近期驗證。要不要對「授予或撤除 admin、重設 MFA、改他人信箱」要求重驗或雙人核可？
8. **精選成果權限：** 需求寫「網站管理員」，程式碼要求「編輯以上」，以哪個為準？

## 未能驗證的部分

- **被 proxy 擋住的來源：** `security-tracker.debian.org`、`osv.dev`、`bun.sh`。所以 libxml2 的 CVE 狀態未查，Node 的修補版本只來自二手新聞。
- **沒有 `node_modules`：** TanStack 的 CSRF 結論是從 SSR smoke 測試推論的；第三方套件內部是否呼叫 brotli 也無法檢查。
- **Bun 實測只做了 1.4.4：** fetch 會送 `br` 並自動解碼、`node:http` 不解碼，這些行為沒有在 1.3.14 重測。
