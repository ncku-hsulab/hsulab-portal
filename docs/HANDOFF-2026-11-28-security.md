# 交接：2026-11-28 資安審查與第一批修補（給本地 Claude）

你是在使用者本機工作的 Claude，可以使用 kubectl、SSH，以及使用者已登入的 `gh`。雲端 session 已完成程式碼審查和第一批修補，但它碰不到叢集、主機、NAS 和 GitHub 設定。這份文件請你補上這些「正式環境待確認」的證據，並在有資料庫的環境驗證修補，結果寫回本 repo 交給雲端 session 繼續。

開始前，依 `AGENTS.md` 讀取 `devtools/AGENTS.shared.md`、兩個 repo 的 `AGENTS.md` 與 `REQUIREMENTS.md`。審查結果在 `docs/security-review-2026-11-28/`：`README.md` 是總結；各細節報告逐項列出嚴重度、可信度、行號、前提與修法。

## 0. 規則（務必遵守）

- **預設唯讀。** 第 2～5 節全部只能讀取。不要 apply、patch、delete、restart、改 GitHub 設定，也不要送測試流量到正式站。任何會改變正式環境的動作，先列出精確指令和影響，等使用者在對話中明確同意再做。
- **不輸出秘密值。** Secret 只列 key 名稱；kubeconfig、token、私鑰、密碼、連線字串都不能寫進輸出或 repo。看 Secret 用 `kubectl get secret X -o jsonpath='{.data}' | jq 'keys'`，不要用 `-o yaml`。
- **不寄信、不邀請、不動帳號。** 不要觸發寄碼、通知或推播，也不要在正式 DB 寫入。DB 查詢只用 `SELECT`，並在唯讀交易中執行（`BEGIN READ ONLY; … ROLLBACK;`）。
- 本地 workspace 依共用規則是兩個並列目錄 `portal/`（本 repo）與 `website/`；GitHub 名稱是 `ncku-hsulab/hsulab-portal` 與 `ncku-hsulab/hsulab-web`。

## 1. 目前狀態

| repo | branch | commit | 內容 |
|---|---|---|---|
| hsulab-portal | `claude/admiring-franklin-7pdx3r` | `1bf7f70`，base main `07e50f2` | SAML byte 層級檢查與 xmllint 限制、子程序最小 env、收信 regex、重驗 TOTP 鎖、email 碼綁定用途與地址、限流、release 綁定 SHA、Bun 1.4.4 |
| hsulab-web | `claude/admiring-franklin-7pdx3r` | `2fc97af`，base main `f53156c` | `identityRevokedAt` 撤銷、解綁清理、slug 授權、`/login` 重導、sharp 前置檢查、本文上限、限流來源、事件 URL、release 綁定 SHA、Bun 1.4.4 |

兩個 branch 都**還沒 merge、沒開 PR、沒部署**。修補內容見 `docs/security-review-2026-11-28/portal-fixes.md` 與 `web-fixes.md`。

雲端已跑過的檢查（Node 22、無 DB）：
- Portal：typecheck、lint、format、`bun audit`；API 測試 216/217，唯一失敗的 `saml.test.ts:250`（`saml.SamlLib` undefined）在修補前就已失敗；dashboard 117/117。
- Web：typecheck、lint、format、`bun audit`、build；測試 200/200。

**沒跑過的檢查：** 兩個 repo 的 `*.integration.*`、Web 的 `test:ssr`、兩支手寫 migration 的實際套用。

## 2. 在本機或測試 DB 驗證修補（不碰正式環境）

在兩個 repo 切到 `claude/admiring-franklin-7pdx3r`。依 `docs/LOCAL-DEVELOPMENT.md`，用 mise 的 Node 24.20.0 與 Bun 1.4.4，DB 用本機 compose 的 PostgreSQL。

1. `bun install --frozen-lockfile`，確認 `bun.lock` 沒有變動。
2. Portal：`bun run db:generate`、`bun run db:migrate`，然後跑 `bun run check` 與全部 `apps/api/test/*.integration.ts`。新 migration 是 `prisma/migrations/202611280003_email_challenge_purpose`。
3. Web：`bun run db:migrate`、`bun run check`、`bun run test:integration`、`bun run build && bun run test:ssr`。新 migration 是 `prisma/migrations/202611280006_identity_revoked`；新的整合測試是 `test/content-slug-ownership.integration.mjs`。
4. 在本機把兩邊接起來，手動走一次流程：
   - Portal 的 email 碼登入、重驗（email 碼、TOTP、passkey）、換信箱。
   - 一個 SAML SP 的 redirect 與 POST binding，含已簽章和未簽章兩種。
   - Web 的登入、登出、推播訂閱、ICS 下載、建立翻譯。
5. 失敗時記下指令、輸出與你判斷的原因。可以在同一個 branch 上提交**修正測試或程式的 commit**；commit 訊息要說明原因，且不能為了變綠而刪除或略過測試。

## 3. GitHub 設定（`gh`，只讀）

逐項記錄結果；若 API 回 403，記下錯誤訊息。

1. **Self-hosted runner（最優先）**：`gh api orgs/ncku-hsulab/actions/runners`，以及兩個 repo 的 `repos/ncku-hsulab/<repo>/actions/runners`。只要還有 `hsulab-nas-deploy` 或任何 self-hosted runner，就**立刻回報使用者**：舊的 NAS runner 掛載了 `docker.sock`，等於讓任何 writer 拿到 NAS root（`deploy/nas/runners.yaml`）。
2. 組織方案與成員：`gh api orgs/ncku-hsulab --jq '{plan:.plan.name, two_factor:.two_factor_requirement_enabled, default_perm:.default_repository_permission}'`；兩個 repo 的 collaborators（含 permission）；teams 及其 repo 權限。
3. Branch／tag 保護與 rulesets：`repos/<repo>/branches/main/protection`、`repos/<repo>/rulesets`、`repos/<repo>/tags/protection`。
4. Environments：`repos/<repo>/environments` 的 `production` 與 `cloudflare-mail`，記錄 protection rules、reviewers、deployment branch policy，以及 environment secrets 的**名稱**。另外列出 repo 層級 secrets 的名稱，特別確認 `CLOUDFLARE_MAIL_API_TOKEN` 在哪一層。
5. Actions：`repos/<repo>/actions/permissions`、`.../permissions/workflow`（預設 token 權限，以及能否核准 PR）、allowed actions。
6. GHCR packages：`hsulab-portal`、`hsulab-portal-dashboard`、`hsulab-web`、`*-release`、`hsulab-backup` 的 visibility，以及哪些 repo／人可以 write。

## 4. K3s 叢集（kubectl，只讀）

Production namespace 是 `hsulab-production`；也要檢查其他相關 namespace，例如 flux-system 和 monitoring。

1. **NetworkPolicy 是否真的生效**：
   - 確認 K3s 啟動參數沒有 `--disable-network-policy`（`ps aux | grep k3s`，或看 `/etc/rancher/k3s/config.yaml`）。
   - `kubectl get netpol -A -o yaml`，與 `node deploy/k8s/render.mjs` 產生的 manifest 比對，列出差異。用 repo 文件記載的方式 render；如果需要真實值才能 render，改用 dry-run 或文件說明的樣板，不要讀 Secret 值。
2. **Pod 實際的 securityContext**：
   - 每個 Pod 的 `runAsUser`／`runAsNonRoot`／`readOnlyRootFilesystem`／`allowPrivilegeEscalation`／`capabilities`／`seccompProfile`／`automountServiceAccountToken`。
   - namespace 是否套用 Pod Security admission label。
3. **Secret 掛載範圍**：
   - 每個 Deployment／CronJob 用 `envFrom` 或 `secretKeyRef` 引用了哪些 Secret，各 Secret 有哪些 key（只列名稱）。
   - 重點：`portal-runtime` 的 key 清單，以及 `api` 容器是否整份 `envFrom`。
4. **DB 角色**：在 Portal 與 Web 的 postgres Pod 內，以唯讀方式跑 `\du`，或 `SELECT rolname, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles;`。確認應用程式連線用的角色是否是 superuser。
5. **Flux**：`kubectl get ocirepository,kustomization -A -o yaml`。記錄 `ref`（tag 或 digest）、有沒有 `verify`、目前 revision 與最近的 reconcile 狀態。
6. **Traefik 實際送出的安全標頭**：列出部署中的 Traefik 設定與 middleware，確認 CSP 的 `script-src` 是 Report-Only 還是強制執行，以及 HSTS、frame、Referrer-Policy。
7. **映像內容**：
   - 以目前正式環境的 Portal api 映像 digest 跑 `docker run --rm --entrypoint sh <image> -c 'dpkg -l | grep -E "libxml2|xmllint"; node --version'`，在本機執行即可，不要在叢集裡 exec。
   - 用 Web 映像確認 `bun --version`，並 grep `node_modules` 裡的 `createBrotliDecompress|brotliDecompress|DecompressionStream`。
   - 依 libxml2 版本查 Debian security tracker（https://security-tracker.debian.org/tracker/source-package/libxml2），列出 bookworm 未修補的 CVE。

## 5. 主機與 NAS（SSH，只讀）

1. **K3s VM 111（10.70.50.1）**：
   - `systemctl cat hsulab-release.service hsulab-release.timer hsulab-backup@.service`，以及 `systemctl show -p User,ProtectSystem,NoNewPrivileges,PrivateTmp hsulab-release.service`。
   - 它用的 kubeconfig 是哪個身分、有沒有 cluster-admin。只看 `kubectl auth can-i --list --as=...`，或 RBAC binding 名稱，不要印出 kubeconfig 內容。
2. **NAS（10.70.0.46）**：
   - `docker ps --format '{{.Names}} {{.Image}}'`，確認舊的 runner 容器是否還在跑。
   - Portal 使用的 DSM 帳號屬於哪個群組、是否為 administrators。只看帳號名稱與群組，不要讀密碼。
3. **Cloudflare Tunnel 到 Traefik 的來源 IP**：
   - Portal 的限流信任 `TRUSTED_PROXY_IPS` 與 `cf-connecting-ip`；Web 的限流用伺服器看到的 peer address。
   - 確認 cloudflared → Traefik → Pod 這條路徑上，Pod 看到的 peer address 和 header 是什麼，以及 Traefik 會不會覆寫或移除用戶端自帶的 `cf-connecting-ip`／`x-forwarded-for`。依據 `deploy/k8s/render.mjs` 與實際設定判斷，不要對正式站送偽造 header。

## 6. 正式 DB 唯讀查詢（Portal）

用 `BEGIN READ ONLY; … ROLLBACK;`。只輸出彙總或設定欄位，不輸出 email、姓名或任何 token。

1. SAML SP 清單：slug、是否啟用，以及是否要求或實際送出已簽章的 AuthnRequest。確認對應的 schema 欄位後再查。這個結果決定能不能改成「先驗簽再解析」。
2. 閘道 upstream 已核准的 CIDR／主機清單，是否涵蓋 PVE `10.70.1.10`、NAS `10.70.0.46` 或 K3s API。
3. 有幾個 OIDC client 是成員自建的（非 first-party）。
4. 永不到期的個人 access token 數量（只要數字）。

## 7. 回報格式

把結果寫到 `docs/security-review-2026-11-28/LOCAL-FINDINGS.md`，commit 到 `claude/admiring-franklin-7pdx3r` 並 push。不要開 PR。

- 第 2～6 節每一項標記：**已確認安全**／**確認有問題**（附證據）／**無法查**（附原因與錯誤訊息）。
- 證據放指令與經過遮蔽的輸出摘要，不放秘密值。
- 文件最上方先列「需要使用者立刻處理」的項目，例如 runner 仍在註冊、應用程式以 superuser 連 DB、NetworkPolicy 沒有生效。

做完後告訴使用者：可以回到雲端 session，請它讀 `LOCAL-FINDINGS.md` 繼續。

## 8. 等使用者決定的事（不要自行決定）

列在這裡，方便你和使用者討論，但不要實作：

1. 發佈簽章：由人持有、不放在 GitHub 的金鑰在本機簽 release，Flux 和 receiver 只接受這把金鑰簽的版本。或者先升級 GitHub 方案，啟用 tag 保護與 environment reviewers。
2. 拆分 `portal-runtime`：NAS、GitHub App 與 Cloudflare 改由獨立 worker 持有；簽章金鑰獨立保存；NAS 改用非管理員的專用 DSM 帳號。
3. DB 改用非 superuser 的應用角色；Pod 加上 RO rootfs、non-root、seccomp、drop ALL；receiver 降權並加 systemd hardening。
4. 管理員保護（在 Portal 內自行實作，**不使用 Cloudflare Access**）：管理員只能用 passkey；授予／撤除 admin、重設 MFA、改他人信箱時要當下重新驗證；縮短管理員 session。
5. 已啟用 TOTP 的帳號是否仍允許只用 email 碼重驗；成員自建的 OIDC 應用是否顯示同意頁；PAT 是否設上限期限。
6. Web 的幾個行為：Portal 登出或換信箱時是否停止通知；帳號重新啟用後是否自動恢復；已撤銷的成員是否從預約名單隱藏。
7. Portal 是否新增「服務專用的帳號狀態 API」，取代 Web 目前借用管理員 token 做的目錄同步。

雲端 session 收到 `LOCAL-FINDINGS.md` 和使用者的決定後，會接著做第二批：簽章驗證、secret 拆分、Pod 加固與管理員保護，含部署驗證步驟。
