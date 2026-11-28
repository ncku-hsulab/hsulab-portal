# 本機正式環境唯讀查核結果（2026-11-28）

- 執行者：本機 Claude（使用者 Mac；`gh` 帳號為 org admin，但 token 只有 `repo, workflow, read:org, gist, admin:public_key` scope）
- 範圍：`HANDOFF-2026-11-28-security.md` 第 3、4、5、6 節。第 2 節由另一個工作補上。
- 規則：全程唯讀。沒有 apply、patch、delete、restart，也沒有改 GitHub 設定。沒有對正式站送測試流量或偽造 header，沒有寄信。Secret 只列 key 名稱。DB 查詢都包在 `BEGIN READ ONLY; … ROLLBACK;` 裡，只輸出彙總或設定欄位。
- 正式環境當下版本：Portal `v0.1.47`（release ConfigMap，revision `8ec9cd9`，api `hsulab-portal@sha256:56e145b2…`），Web `v0.1.40`（revision `f53156c`，`hsulab-web@sha256:7097f9ec…`）。

---

## ⚠ 需要使用者立刻處理

依嚴重度排序。這裡都沒有修，只列出證據與建議動作。

1. **NAS self-hosted runner 仍可復活（嚴重）**
   - GitHub：`hsulab-portal` 仍註冊 runner `hsulab-protal-nas-46`（id 21，`offline`，labels `self-hosted, hsulab-nas-deploy`）。`hsulab-web` 第一次查詢時有 `hsulab-web-nas-46`（offline），約 1 分鐘後重查變成 `total_count: 0`。我沒有移除它，可能是使用者或其他 session 移除的，請確認。
   - NAS：容器 `hsulab-runners-portal-1`／`hsulab-runners-web-1` 狀態是 `Exited (137) 8 weeks ago`，但**仍然存在**，restart policy 是 `unless-stopped`。兩者都掛載 `/var/run/docker.sock` 和整個 `/volume1/hsulab-services`。runner 的 `.runner`／`.credentials`／`.credentials_rsaparams` 與 `secrets/runner-*-token` 仍在磁碟上。
   - 影響：只要有人啟動容器（`docker start`、在 DSM 點一下、或 Container Manager 重設），portal runner 就會用既有憑證重新上線。之後任何 repo writer 只要推一個 `runs-on: [self-hosted, hsulab-nas-deploy]` 的 workflow，就能拿到 NAS root。job 會排隊等 runner 上線。
   - 建議（需使用者同意後才做）：在 GitHub 移除 runner id 21；在 NAS 上 `docker rm` 兩個容器、刪除 runner 映像、persistent runner 目錄與 registration token 檔。
2. **兩個應用程式都以 PostgreSQL superuser 連 DB（高）**
   - Web：`hsulab_web` 的 `rolsuper/createrole/createdb/replication/bypassrls` 全部是 `t`；`pg_stat_activity` 顯示 app 連線都用 `hsulab_web`。
   - Portal：`hsulab_portal` 是 `rolsuper = t`（createrole、createdb 為 f），app 連線都用 `hsulab_portal`；另有 `hsulab_bootstrap` superuser。
   - 結果：B2／B3 確認成立，應用程式程式碼漏洞可以透過 `COPY … PROGRAM` 在 DB 容器內執行指令。
3. **PVE 管理介面經 apps gateway 暴露在 WAN（使用者已確認是刻意設定，2026-11-28 經主 session 轉達；本次不更動）**
   - Portal DB 中有 AppRoute `pve`：`https://10.70.1.10:8006`，`ingress=WAN`、`access=SSO_ROLES`（1 條角色規則）、`upstreamInsecure=true`，`sourceAllowlist` 為空，由成員擁有（`ownerId` 非 null）。
   - kube-system Traefik 的 `portal-dynamic/apps.yaml` 有對應的 router `Host(pve.apps.hsulab.net)`，掛在 entrypoint `apps-wan`（WAN 140.116.167.101:443）。
   - 影響：PVE（VM 111 所在的 hypervisor）登入頁從網際網路就能連到，只隔著 Portal SSO 角色檢查加上 PVE 自己的登入。這正是 README「閘道 upstream 是否涵蓋 PVE」的疑慮，而且已經在線上。
4. **Grafana 匿名 Viewer 公開在 WAN（中高，請確認）**
   - AppRoute `grafana` 指向 `monitoring/kube-stack-prometheus-grafana`（ClusterIP `10.43.240.229:80`），`ingress=WAN`、`access=PUBLIC`，成員擁有。
   - Grafana 設定 `[auth.anonymous] enabled = true, org_role = Viewer`，並且 `[users] viewers_can_edit = true`，所以匿名 Viewer 也能使用 Explore。這組設定來自 infra-wan commit `43e38d6`（2026-11-27）。
   - 影響：任何網際網路使用者都能以 Viewer 身分瀏覽 dashboard，並透過資料來源查詢 Prometheus（叢集拓撲、Pod、IP、流量）。另外，閘道可以把流量導到叢集內任意 ClusterIP，所以 `monitoring` 的 `cloudflare-only` ingress 限制在這條路徑上沒有作用。
5. **NetworkPolicy 有生效**：K3s 沒有 `--disable-network-policy`，kube-router 的 policy chain 數量與 netpol 數量一致。這一項不需要緊急處理，詳見 4.1。
6. **`cf-connecting-ip` 可繞過 Cloudflare 直接偽造（中）**：`hsulab-public` ingress 掛在 WAN `apps-wan` entrypoint 上，但沒有 Cloudflare-only allowlist。Traefik 不會處理 `cf-connecting-ip`，而 Portal 與 Web 都信任 sidecar 傳來的這個 header。結果是直連 origin 的人可以偽造來源 IP，限流與稽核 IP 都可能被繞過或汙染。詳見 5.3。
7. **GitHub 組織沒有強制 2FA**：組織 owner 之一 `hsulab000` 沒有啟用 2FA。私有 repo 在 Free 方案下沒有任何 branch／tag 保護，所以 repo admin 帳號被盜，就等於能部署到正式環境（S1）。

---

## 2. 本機驗證

Environment: mise Node 24.20.0 / Bun 1.4.4. Local compose PostgreSQL (portal :55432, website :55433) and Mailpit.
- Throwaway databases `portal_sec_verify` and `website_sec_verify` were used and dropped afterwards. The shared dev DBs `portal` and `website_dev` were not touched.
- Portal integration tests each use the fixed `portal_*_test` database they assert. Each test got that database freshly dropped, recreated and migrated, and tests ran one at a time.
- Commits tested: portal `sec/portal` @ `41888f1`; web `sec/web` @ `2fc97af`, plus fix `02d115f`.

### 2.1 Frozen install: confirmed safe
- `bun install --frozen-lockfile` passed in both repos (portal 563 packages, web 554).
- `bun.lock` is unchanged and the working trees are clean.

### 2.2 Portal: confirmed safe
- `db:generate` passed.
- Migrations: all 36 applied to a fresh DB, including `202611280003_email_challenge_purpose`. `prisma migrate status` reports up to date.
  - `migrate diff` (DB → schema) shows only a pre-existing, unrelated drift on the `InventoryRun_provider_fkey` FK (drop/re-add). The new migration matches the schema exactly.
  - `bun run db:migrate` (`prisma migrate dev`) blocks waiting for interactive input because of that drift. It was stopped and replaced by `migrate status` / `migrate diff`.
- `bun run check`: **pass**.
  - `bun audit`: 0 vulnerabilities.
  - Format, lint, `tsc` and the OpenAPI check pass.
  - API tests 217/217.
  - Dashboard: 117/117 (bun test), plus lint (1 pre-existing a11y warning), typecheck and format.
  - mail-worker 1/1; inbound worker check passed; wrangler dry-runs OK.
- `apps/api/test/*.integration.ts`: **33/33 pass**. Each printed its success line, with no assertion errors.
  - admin-create, app-categories, app-routes-flow, application-icons (local private S3), application-links, application-sso, audit-flow, directory-preferences
  - email-change, email-flow, github-membership, github-people, inventory-flow, last-admin, mailbox-admin-flow, mailbox-flow (local private S3)
  - mfa-flow, nas-lifecycle, nas-vault, notifications, oauth-flow, oidc-adapter, oidc-flow, onboarding-flow
  - operator-admin, passkey-flow, reauth-flow, retention, route-sso-link, saml-flow, session-flow, sign-in-removal, user-list
  - Extra: `mfa-reset.security.mjs` also passes.
  - Local xmllint is macOS libxml 2.9.13.

### 2.3 Web: confirmed safe after a test-fixture fix
- `db:migrate`: all 45 applied, including `202611280006_identity_revoked`. `migrate diff` against the schema is empty.
- `bun run check`: **pass**. `bun audit` 0 vulnerabilities; unit tests 200/200.
- `bun run test:integration`: first run **117/122**, after fix **122/122**.
  - The five failures were fixtures that did not match the fixed behaviour, not code regressions:
    - `calendar-overhaul` (×2) and `notifications` (×2): fixture members had no `centralIssuer`/`centralSubject`. The new `isActiveIdentity` gate intentionally skips email/push delivery, push action tokens and the ICS feed for unbound profiles (results were `SKIPPED`, the feed returned null, and the invitation was not pushed).
    - `content-slug-ownership` (new test): it inserted a co-author at `position: 1`. The creator already holds position 1 (positions are index+1), which hit the `PostAuthor_postId_position_key` unique violation.
  - Fix commit **`02d115f`** on `sec/web`: bind the fixture members to a fixture issuer, and use `position: 2`. No assertion was removed or relaxed. Not pushed.
- `bun run build`: **pass**.
- `bun run test:ssr`: **pass** after `bun run db:seed` on the throwaway DB (the smoke test expects seeded publications). Covers CSRF, public pages, escaping, DB outage and 404.

### 2.4 Manual flows (live processes, local only)
Setup:
- Portal API ran as a real process on 3101 (OIDC 3102, SAML 3103), pointed at `portal_sec_verify` with real SMTP to Mailpit.
- Dashboard ran on 5281 through a temporary, uncommitted vite config whose proxy points at 3101.
- Website dev server ran on 5282, pointed at `website_sec_verify`, with the OIDC client's redirect overridden to 5282 in process env only.
- The Portal flows were driven over HTTP by a script. The Web flows were driven in the built-in browser.

| Flow | Result |
|---|---|
| Portal email-code sign-in (code read from Mailpit) | **Pass.** The code is one-use. |
| Purpose binding | **Pass.** A REAUTH code sent to `/auth/email/verify` returns 401. |
| Reauth with an email code | **Pass.** 403 `recent_login_required` before; 200 after; the code is one-use. |
| Email change | **Pass.** The code goes to the new address and the change applies. A SIGN_IN code mailed to the old address before the change is rejected afterwards (401). The old address no longer signs in, and the current session survives. |
| TOTP | **Pass.** Enrolment confirms, and reauth by TOTP succeeds. Replaying the same step returns 400. 8 parallel wrong codes gave exactly 5 counted failures in total (1 earlier replay + 4 `invalid_mfa_code`), then `too_many_attempts`, and the lock held for a correct code. This shows the B1 race fix. |
| Passkey | **Pass.** Real registration through `/me/passkeys/options`+`verify` with a software P-256 authenticator (fmt `none`), then reauth by assertion. The challenge is one-use. |
| SAML (static SP via `SAML_SP_JSON`) | **Pass.** A signed HTTP-Redirect AuthnRequest with no session redirects 303 to `/login`. With a session it shows the continue page; the POST returns a SAMLResponse to the registered ACS, and samlify on the SP side verified the IdP signature and NameID. Replaying the POST returns 400; a cross-origin POST returns 403. |
| SAML negative cases | **Pass.** Unsigned, signature-stripped and tampered-signature requests each return 400. A request with an injected DOCTYPE also returns 400, but it is unsigned too, so this does not isolate the byte gate. The gate itself is covered by unit tests. |
| Portal logout | **Pass.** `/me` returns 401 afterwards. |
| Web OIDC login | **Pass.** Login reused the Portal session and returned to `/workspace`, and the member was auto-created with `website:admin`. |
| Web translation create | **Pass.** Done through the real `changeAdminContent` server-function RPC: creating zh and then en with the same slug by the owner gives 2 posts. The cross-member case is covered by the `content-slug-ownership` integration test. |
| Push subscribe (`savePushSubscriptionFn`, synthetic FCM endpoint) | **Pass.** Saving is idempotent. Another member's endpoint with different keys returns `FORBIDDEN`. The same endpoint with the same keys transfers to the caller. |
| ICS download | **Pass.** `/calendar-feed/<token>.ics` returns 200 `text/calendar` without cookies. With `identityRevokedAt` set it returns 404, and after clearing it returns 200 again (re-fetched with `cache: no-store`). |
| Web logout | **Pass.** A POST with `pushEndpoint` returns 303 and deletes that endpoint's subscription for the signed-in member. The UI logout goes through Portal end-session, so `/workspace` afterwards redirects to Portal login. A cross-origin POST (curl, `Origin: https://evil.example`) returns 403. `/login?returnTo=//evil.example/x` normalises to `/workspace`. |

Notes:
- **Feed 404 caching (minor).** The feed's 404 also carries `cache-control: private, max-age=300`, so a client can cache "revoked" or "restored" for up to 5 minutes. Behaviour is as designed; noted for awareness.
- **Logout first attempt.** On the first logout attempt the endpoint was passed through a page global that probably did not carry over. Re-running with explicit endpoints deleted both subscriptions as expected.
- **Dashboard did not continue to OIDC (environment only).** After the email-code login, the dashboard did not continue to the OIDC interaction. This is because the temporary dashboard ran without `VITE_OIDC_ISSUER_ORIGIN` for :3102, so `safeReturnTo` correctly refused the target. It is not a finding; the login was continued by re-entering `/auth/login`.

### Not verified
- **Passkey in a real browser.** The built-in browser cannot complete WebAuthn, so the passkey flows used a software authenticator over HTTP.
- **Real browser push.** A real browser push subscription and delivery (no push service in the pane) was not tested. Subscription handling was exercised through the server function with synthetic endpoints.
- **SAML POST-binding AuthnRequest.** The IdP only accepts HTTP-Redirect AuthnRequests by design. "POST" here is the continue-page POST and the HTTP-POST response.
- **Managed (DB-configured) SAML apps.** These were covered only by `application-sso.integration.ts`, not by the manual flow.
- **xmllint version.** Behaviour with the production Debian libxml2 was not tested; the local xmllint is macOS libxml 2.9.13.

---

## 3. GitHub 設定（`gh`，只讀）

### 3.1 Self-hosted runner — **確認有問題**
```
gh api repos/ncku-hsulab/hsulab-portal/actions/runners
→ total_count 1: {id:21, name:"hsulab-protal-nas-46", os:Linux, status:offline, busy:false,
   labels:[self-hosted, Linux, X64, hsulab-nas-deploy]}
gh api repos/ncku-hsulab/hsulab-web/actions/runners
→ 第一次（約 02:40Z）：hsulab-web-nas-46 offline, labels 同上
→ 第二次（02:41:05Z）：{"total_count":0,"runners":[]}
gh api repos/ncku-hsulab/hsulab-infra/actions/runners → total_count 0
gh api orgs/ncku-hsulab/actions/runners
→ 403 "You must be an org admin or have the runners and runner groups fine-grained permission."
   （使用者是 org admin，但 token 缺 admin:org scope）
```
- org 層級的 runner 清單**無法查**：需要先 `gh auth refresh -h github.com -s admin:org`。
- NAS 端容器狀態見 5.2。

### 3.2 組織方案與成員 — **確認有問題**（2FA 未強制）
```
gh api orgs/ncku-hsulab → plan=free, seats=1, filled_seats=10,
  two_factor_requirement_enabled=false, default_repository_permission=read,
  members_can_create_repositories=true
members=10，org owner（role=admin）=3：ChenBoAn, henry753951, hsulab000
members?filter=2fa_disabled → 5 人：henry753951-test, Homie-Huang, hsulab000, HUANG-HOMIE, P1nYuc
outside collaborators = 0
```
- Repo 權限（hsulab-portal、hsulab-web 相同）：
  - admin：`henry753951`、`ChenBoAn`、`pinhao0827`、`hsulab000`。
  - read：其餘 6 人。
  - 沒有 write／maintain 層級。
- Teams：
  - `administrator`（成員：henry753951、ChenBoAn、pinhao0827、hsulab000）對兩個 repo 都是 **admin**。
  - `infrateam`（henry753951）對兩個 repo 也是 admin。
- `hsulab-infra`（Flux 的 GitRepository 來源，見 4.5）：admin 是同樣 4 人。
- 重點：
  - 能推 tag 或部署的帳號是 4 個 admin，其中 `hsulab000` 是 org owner，而且**沒有 2FA**。
  - Portal 的 GitHub App 有 Members: write，可以把人加入 `administrator` team，等於直接拿到兩個 repo 的 admin（B1 第 3 點確認可行）。

### 3.3 Branch／tag 保護與 rulesets — **確認有問題**（方案不支援）
```
repos/<repo>/branches/main/protection → 403 "Upgrade to GitHub Pro or make this repository public to enable this feature."
repos/<repo>/rulesets               → 同上 403
repos/<repo>/tags/protection        → 404（舊 API 已移除）
repos/<repo>/branches/main          → protected:false
orgs/ncku-hsulab/rulesets           → 404（另需 admin:org scope）
```
兩個 repo 結果相同。

### 3.4 Environments 與 secrets — **部分安全、部分有問題**

| repo | environment | protection | reviewers | deployment policy | env secrets | admins bypass |
|---|---|---|---|---|---|---|
| portal | `cloudflare-mail` | 只有 branch_policy | **無** | custom：tag `v*` | `CLOUDFLARE_MAIL_API_TOKEN` | true |
| portal | `production` | 只有 branch_policy | **無** | custom：branch `main`、tag `v*` | （無） | true |
| web | `production` | 只有 branch_policy | **無** | custom：branch `main`、tag `v*` | （無） | true |

- 各層 secret：
  - Repo 層級 secrets：兩個 repo 都是空的；組織 secrets 對兩個 repo 也是空的。
  - Repo variables：portal 有 `MAIL_WORKER_DEPLOY_ENABLED`、`PRODUCTION_DEPLOY_ENABLED`；web 有 `PRODUCTION_DEPLOY_ENABLED`。
- 判定：
  - **已確認安全**：`CLOUDFLARE_MAIL_API_TOKEN` 是 environment secret，不是 repo secret，一般 branch workflow 讀不到。
  - **確認有問題**：tag 沒有保護，任何 admin 都能推一個 `v*` tag 進入 `cloudflare-mail` 讀出 token。`production` environment 沒有 reviewer，只是旗標。目前能寫入的只有 4 個 admin，所以風險限於這 4 個帳號，其中一個沒有 2FA。

### 3.5 Actions 權限 — **已確認安全**（附低風險項）
```
actions/permissions          → enabled:true, allowed_actions:"all", sha_pinning_required:false
actions/permissions/workflow → default_workflow_permissions:"read", can_approve_pull_request_reviews:false
actions/permissions/access   → access_level:"none"
orgs/ncku-hsulab/actions/permissions → 403（需 admin:org）
```
兩個 repo 結果相同。
- 預設 token 是唯讀，也不能核准 PR，這部分安全。
- 低風險：`allowed_actions: all`，而且沒有要求 SHA 釘選。目前的 workflow 本身都已用 SHA 釘選。

### 3.6 GHCR packages — **無法查**（部分）
- `gh api orgs/ncku-hsulab/packages?package_type=container` 回 403 "You need at least read:packages scope"。需要使用者執行 `gh auth refresh -h github.com -s read:packages`，write 權限另需在網頁的 package settings 查看。
- 替代證據：對 `hsulab-portal`、`hsulab-portal-dashboard`、`hsulab-web`、`hsulab-portal-release`、`hsulab-web-release`、`hsulab-backup` 取匿名 pull token 再列 tags，全部回 **403**，表示這些都**不是 public**（推定 private）。
- 「誰可以 write」與「Manage Actions access」**無法查**。

---

## 4. K3s 叢集（只讀）

### 4.1 NetworkPolicy 是否生效 — **已確認安全（有生效）**，與 render 的差異如下
```
ssh hsulab-k3s 'ps -eo args | grep k3s'     → /usr/local/bin/k3s server
systemctl cat k3s                             → ExecStart=/usr/local/bin/k3s server '--cluster-init'
/etc/rancher/k3s/config.yaml                  → 只有 kubelet-arg image-gc-high/low-threshold
k3s v1.34.6+k3s1；nodes: k8s-control-plane Ready，k8s-worker-1 NotReady
iptables-save | grep -c KUBE-ROUTER           → 369
KUBE-NWPLCY-* chains                          → 29（27 個 policy + COMMON + DEFAULT），與 `kubectl get netpol -A` 的 27 個一致
```
- 沒有 `--disable-network-policy`，kube-router 的 netpol controller 正在運作。
- 本次**沒有**從 Pod 內做連線實測，因為那會在叢集內產生測試流量，超出本次唯讀範圍。如需實測，請使用者另行同意。

**與 `render.mjs` 的差異**
- render 方式：在 scratchpad 以假的不可變 digest 執行 `node deploy/k8s/render.mjs`，與 `kubectl get netpol -A -o json` 依 spec 正規化後比對。
- **一致（13 個）**：`default-deny`、`web-postgres`、`web-s3`、`portal-app`、`portal-postgres`、`portal-s3`、`portal-api-prometheus`、`booking-expiry`、`backup-export`、`web-migration`、`web-migration-db`、`portal-migration`、`portal-migration-db`。
- **只在 render、正式環境沒有**：`apps-gateway`、`cloudflared`。正式環境沒有這兩個 workload：ingress 改走 kube-system Traefik，閘道改用 kube-system 的 gateway-agent。
- **內容不同**：`web-app`。render 有 ingress `from app=cloudflared :8080`；正式環境的 `web-app` **沒有 ingress 規則**，改由 `public-traefik` 允許入站。egress 相同。
- **只在正式環境**：
  - `public-traefik`：kube-system `app.kubernetes.io/name=traefik` → `app in (web, portal)` 的 :8080。
  - `portal-api-gateway-agent`：kube-system gateway-agent → `app=portal` 的 :3001。
  - `hsulab-backup`：egress 只到 NAS `10.70.0.46:22`、`10.43.0.1:443`、`10.70.50.1:6443`。
  - `portal-gateway-example`：ingress 只允許 kube-system traefik → :8080；policyTypes 含 Egress 但沒有 egress 規則，等於拒絕所有 egress。
  - `umami`、`web-postgres-umami`、`web-to-umami`、`web-umami`：其中 `web-to-umami` 與 `web-umami` 內容相同，重複了。
- 其他 namespace：
  - `flux-system`：Flux 預設的 `allow-egress`（全部 egress）、`allow-scraping`、`allow-webhooks`（任何 namespace → notification-controller）。
  - `kube-system`：只有 `portal-gateway-agent`。**kube-system Traefik 本身沒有任何 netpol**，egress 不受限，而且閘道可導向任意 upstream，包括 ClusterIP 與 PVE，見緊急第 3、4 點。
  - `monitoring`：沒有 netpol。

### 4.2 Pod securityContext 與 PSS — **確認有問題**（與 B3 報告一致）
下表的 UID／CapEff／Seccomp 是用 `crictl inspect` 取得 PID 後，讀 `/proc/<pid>/status` 的實際值。

| Pod/容器 | 實際 UID | runAsNonRoot | RO rootfs | allowPrivEsc | caps | Seccomp | SA token |
|---|---|---|---|---|---|---|---|
| web/app ×2、booking-expiry | 1000 | 未設 | 否 | false | drop ALL（CapEff 0） | **0（Unconfined）** | false |
| portal/api ×2、inventory | 1000 | 未設 | 否 | false | drop ALL | **0** | false |
| portal/dashboard ×2 | **0（root）** | 未設 | 否 | false | **未 drop**（CapEff `a80425fb`，即 docker 預設 caps） | **0** | false |
| web/proxy、portal/proxy（Traefik sidecar） | **0（root）** | 未設 | 是 | false | drop ALL（CapEff 0） | **0** | false |
| web/portal postgres | 999 | — | 否 | false | drop ALL | 0 | false |
| web/portal s3 | 10001 | — | 否 | false | drop ALL | 0 | false |
| backup-export | 1000 | 未設 | 否 | false | drop ALL | 0 | false |
| umami、portal-gateway-example | 1001／1000 | true | 否／是 | false | drop ALL | **2（RuntimeDefault）** | false |

- 所有容器的 `NoNewPrivs` 都是 1。
- kubelet 沒有 `--seccomp-default`，所以未設 seccomp 的容器都是 Unconfined。
- Namespace PSS label：
  - `hsulab-production`：`enforce=baseline`，與 render 一致，不是 restricted。
  - `flux-system`：`warn=restricted`。
  - `synology-csi`：`enforce=privileged`。
  - 其餘（`kube-system`、`monitoring`、`coder`、`ai` 等）沒有 PSS label。
- 參考：kube-system `kube-vip-public` 是 hostNetwork 並有 `NET_ADMIN/NET_RAW`，`monitoring/node-exporter` 是 hostNetwork。兩者都屬常見設定。

### 4.3 Secret 掛載範圍 — **確認有問題**（B1 成立）
```
kubectl -n hsulab-production get deploy,sts,cronjob,job -o json | jq（只取 envFrom / secretKeyRef 名稱）
```

| Workload [容器] | 引用 |
|---|---|
| Deployment/portal [api] | **`envFrom: secret/portal-runtime`（整份）** |
| Deployment/portal [inventory] | portal-runtime 的 `DATABASE_URL`、`SYNC_GITHUB_{ORG,APP_ID,INSTALLATION_ID,PRIVATE_KEY_PEM,MEMBERSHIP_ENABLED,ADMIN_TEAM}`、`SYNC_CLOUDFLARE_{ACCOUNT_ID,TOKEN}`、`SYNC_INTERVAL_MINUTES` |
| Deployment/portal [dashboard]／[proxy] | 無 |
| Deployment/web [app]、Deployment/booking-expiry [worker] | `envFrom: secret/web-runtime`（整份） |
| Deployment/backup-export | infra 的 `S3_ACCESS_KEY_ID/SECRET`、`PORTAL_S3_ACCESS_KEY_ID/SECRET` |
| CronJob/hsulab-backup-{hourly,daily} | infra 的 `WEB_DB_PASSWORD`、`PORTAL_DB_PASSWORD`、兩組 S3 key；backup-target 的 `user`、`host`；並掛載 `backup-target` volume |
| StatefulSet/{web,portal}-postgres | infra 的 `{WEB,PORTAL}_DB_PASSWORD` |
| StatefulSet/{web,portal}-s3 | infra 的對應 S3 key |
| Deployment/umami | umami-runtime 的 `DATABASE_URL`、`APP_SECRET` |

各 Secret 的 key 名稱（`jsonpath={.data} | jq keys`）：
- `portal-runtime`（63 個 key）：
  - 一般設定：`APP_ROUTE_INTERNAL_SUFFIX, APP_ROUTE_SUFFIX, HOST, NODE_ENV, OIDC_ISSUER, OIDC_PORT, PORT, PUBLIC_ORIGIN, TRUSTED_PROXY_IPS, TRUST_PROXY`
  - 資料庫與物件儲存：`DATABASE_URL, S3_ACCESS_KEY_ID, S3_BUCKET, S3_ENDPOINT, S3_FORCE_PATH_STYLE, S3_MAIL_BUCKET, S3_REGION, S3_SECRET_ACCESS_KEY`
  - 第三方登入：`DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET`
  - IdP 與 MFA：`MFA_ENCRYPTION_KEY, OIDC_CLIENTS_JSON, OIDC_COOKIE_KEYS, OIDC_JWKS_JSON, OIDC_STORAGE_KEY, OTP_SECRET, FORWARD_AUTH_SECRET, WEBSITE_DIRECTORY_CLIENT_ID`
  - 閘道：`GATEWAY_AGENT_TOKEN, GATEWAY_ALLOW_ANY_UPSTREAM, GATEWAY_BLOCKED_CIDRS, GATEWAY_CONFIG_SIGNING_KEY, GATEWAY_TOKEN_KEY, GATEWAY_WAN_ADDRESS, GATEWAY_WAN_ENABLED`
  - 收信與寄信：`MAILBOX_SIGNING_JWK, MAILBOX_STORAGE_LIMIT_BYTES, MAILBOX_STORAGE_TOKEN, MAILBOX_VERIFY_JWK, MAILBOX_WORKER_ORIGIN, MAIL_WORKER_TOKEN, MAIL_WORKER_URL`
  - NAS：`NAS_API_CA_PEM, NAS_API_ORIGIN, NAS_API_PASSWORD, NAS_API_SERVERNAME, NAS_API_USERNAME, NAS_SYNC_ENABLED`
  - GitHub 與 Cloudflare 同步：`SYNC_CLOUDFLARE_ACCOUNT_ID, SYNC_CLOUDFLARE_TOKEN, SYNC_GITHUB_ADMIN_TEAM, SYNC_GITHUB_APP_ID, SYNC_GITHUB_INSTALLATION_ID, SYNC_GITHUB_MEMBERSHIP_ENABLED, SYNC_GITHUB_ORG, SYNC_GITHUB_PRIVATE_KEY_PEM, SYNC_INTERVAL_MINUTES`
  - 監控與推播：`PROBE_SD_TOKEN, PROMETHEUS_URL, WEB_PUSH_PRIVATE_KEY, WEB_PUSH_PUBLIC_KEY`
  - 備註：沒有 `SAML_PRIVATE_KEY_PEM`。SAML 私鑰改由 DB（`ApplicationSso.secretCiphertext`）保存。
- `web-runtime`：
  - 一般設定：`HOST, NODE_ENV, PORT, TRUSTED_PROXY_IPS, VITE_PORTAL_URL, WEBSITE_PUBLIC_ORIGIN`
  - 資料庫與物件儲存：`DATABASE_URL, S3_ACCESS_KEY_ID, S3_BUCKET, S3_ENDPOINT, S3_FORCE_PATH_STYLE, S3_REGION, S3_SECRET_ACCESS_KEY`
  - 寄信：`MAIL_WORKER_TOKEN, MAIL_WORKER_URL`
  - Umami：`UMAMI_API_PASSWORD, UMAMI_API_URL, UMAMI_API_USERNAME, UMAMI_SCRIPT_URL, UMAMI_WEBSITE_ID`
  - 登入與 session：`WEBSITE_OIDC_CLIENT_ID, WEBSITE_OIDC_CLIENT_SECRET, WEBSITE_OIDC_ISSUER, WEBSITE_SESSION_SECRET`
  - 推播：`WEB_PUSH_PRIVATE_KEY, WEB_PUSH_PUBLIC_KEY, WEB_PUSH_SUBJECT`
- `infra`：`PORTAL_DB_PASSWORD, PORTAL_S3_ACCESS_KEY_ID, PORTAL_S3_SECRET_ACCESS_KEY, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, WEB_DB_PASSWORD`
- `backup-target`：`backup-public.pem, host, known-hosts, transfer-key, user`
- `ghcr-pull-secret`：`.dockerconfigjson`
- `umami-runtime`：`APP_SECRET, DATABASE_URL`
- `umami-admin`：`password, username`

判定：`api` 容器以 envFrom 取得整份 `portal-runtime`，其中包含 NAS 管理員帳密、GitHub App 私鑰、Cloudflare token、OIDC JWKS 與閘道簽章金鑰，**確認有問題**。另外 Web 的 booking-expiry worker 也拿到整份 `web-runtime`，包括 session secret 與 OIDC client secret。

### 4.4 DB 角色 — **確認有問題**（app 是 superuser）
```
psql（BEGIN READ ONLY; SELECT … FROM pg_roles / pg_stat_activity; ROLLBACK;）
web-postgres-0 (PG 17.11, password_encryption=scram-sha-256)
  hsulab_web : super=t createrole=t createdb=t replication=t bypassrls=t login=t
  umami      : 全部 f, login=t
  client backends: usename=hsulab_web db=hsulab_web conns=6
  datdba: postgres、hsulab_web 都屬 hsulab_web
portal-postgres-0 (PG 17.11)
  hsulab_bootstrap : super=t createrole=t createdb=t replication=t bypassrls=t
  hsulab_portal    : super=t createrole=f createdb=f replication=f bypassrls=f
  client backends: usename=hsulab_portal db=hsulab_portal conns=6
  datdba: postgres → hsulab_bootstrap；hsulab_portal → hsulab_portal
```
- 判定的方式：只看 `pg_stat_activity` 中實際連線所用的角色，沒有讀 `DATABASE_URL`。
- 兩邊的應用程式連線角色都是 superuser。
- Portal 已經有獨立的 `hsulab_bootstrap`，但 `hsulab_portal` 仍保留 `rolsuper`，看起來是做到一半的降權。

### 4.5 Flux — **確認有問題**（S1 成立）
```
kubectl get ocirepository,gitrepository,kustomization -A -o json
```

| 物件 | 來源 | ref | verify | interval | 目前 revision | 狀態 |
|---|---|---|---|---|---|---|
| OCIRepository hsulab-portal-release | `oci://ghcr.io/ncku-hsulab/hsulab-portal-release` | **tag `stable`** | **無** | 1m | `stable@sha256:605ebdaf…` | Ready／Succeeded（22:28Z） |
| OCIRepository hsulab-web-release | `oci://ghcr.io/ncku-hsulab/hsulab-web-release` | **tag `stable`** | **無** | 1m | `stable@sha256:26da43d4…` | Ready（22:53Z） |
| Kustomization hsulab-{portal,web}-release | 上述 OCIRepository | — | — | 1m | 同上 | ReconciliationSucceeded（02:43Z），`prune:false`，`serviceAccountName: hsulab-*-release` |
| GitRepository flux-system | `https://github.com/ncku-hsulab/hsulab-infra.git` | branch `main` | **無** | 1m | `main@sha1:47d2220f…` | Ready |
| Kustomization flux-system | path `./clusters/lab` | — | — | 10m | 同上 | `prune:true`，**沒有 serviceAccountName** |

- Release SA 權限（`kubectl auth can-i --list --as=system:serviceaccount:hsulab-production:hsulab-*-release`）：只有 configmaps 的 get/list/watch，加上對自己那個 release ConfigMap 的 patch/update。**已確認安全**：artifact 沒辦法夾帶其他資源。
- kustomize-controller 的參數裡沒有 `--default-service-account`，也沒有 `--no-cross-namespace-refs`，所以 impersonation 是各 Kustomization 自行選擇加入的。
- `cluster-reconciler-flux-system` 把 **cluster-admin** 綁給 kustomize-controller 與 helm-controller。
- 這帶出一個 README 沒列的新項目：`hsulab-infra` repo 的 `main`（沒有 branch 保護，admin 是同樣 4 人）會以 cluster-admin 套用到整個叢集。等於任何能推 `hsulab-infra` main 的人都是 cluster-admin，嚴重度與 S1 同級。
- Release ConfigMap 目前的內容：
  - portal：`version=v0.1.47`、`revision=8ec9cd96…`、`actor=henry753951`，image／dashboard 都用 digest。
  - web：`version=v0.1.40`、`revision=f53156cb…`。

### 4.6 Traefik 實際送出的安全標頭 — **確認有問題**（CSP script-src 仍是 Report-Only）
- 來源：`web-proxy-routes`、`portal-proxy-routes` ConfigMap 的 `routes.yaml`，兩個 sidecar 內容相同。
  - 強制執行的 `Content-Security-Policy`：`base-uri 'self'; object-src 'none'; frame-ancestors 'none'`。
  - `Content-Security-Policy-Report-Only`：`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; …`。**`script-src` 只是 Report-Only**。
  - 其他標頭：
    - `frameDeny: true`（X-Frame-Options DENY）、`contentTypeNosniff: true`、`referrerPolicy: no-referrer`。
    - `permissionsPolicy: camera=(), microphone=(), geolocation=()`。
    - HSTS：`stsSeconds: 86400`、`forceSTSHeader: true`。只有 1 天，沒有 includeSubDomains 或 preload。
  - `noindex`（X-Robots-Tag）套用在 Web 的 `/auth`、`/workspace` 與 Portal 的全部路由。這是今天新增的 middleware。
  - `tunnel-only`：`ipAllowList 10.42.0.0/16`，也就是 pod CIDR。
- Sidecar 參數：
  - `--entrypoints.tunnel.forwardedheaders.trustedips=10.42.0.0/16`。
  - access log 的欄位與 header 預設全部 drop，只保留 StartUTC／RouterName／ServiceName／RequestMethod／DownstreamStatus／Duration／RetryAttempts。**已確認安全**：ICS token 路徑不會寫進 sidecar 的 log。
- kube-system Traefik 與 `hsulab-public` ingress 沒有掛任何 header middleware，安全標頭只來自 sidecar。另外，kube-system Traefik 的 `--api.dashboard=true`，但 Service 只暴露 80／443，entrypoint `traefik` :8080 沒有對外。kube-system Traefik 本身的 access log 設定這次沒有查。

### 4.7 映像內容
- 方法：本機 `docker pull` 失敗，GHCR 回 `permission_denied: The token provided does not match expected scopes`，因為 gh token 缺 `read:packages`。
- 改用的方式：在節點上**只讀**正在執行中容器的 rootfs，也就是 `/proc/<pid>/root/...`。這只讀檔案，沒有 exec、沒有啟動新容器，也沒有讀 `/proc/<pid>/environ`。

**Portal api（`hsulab-portal@sha256:56e145b2…`）**
```
/etc/os-release           → Debian GNU/Linux 12 (bookworm)
/var/lib/dpkg/status      → libxml2 2.9.14+dfsg-1.3~deb12u6, libxml2-utils 2.9.14+dfsg-1.3~deb12u6,
                            openssl/libssl3 3.0.22-1~deb12u2, libc6 2.36-9+deb12u14, zlib1g 1:1.2.13.dfsg-1
node_version.h            → Node 24.20.0
/usr/bin/xmllint          → 存在
```

**Web app（`hsulab-web@sha256:7097f9ec…`）**
- Bun 版本：`/usr/local/bin/bun` 內嵌字串為 `Bun/1.3.14`、`bun-v1.3.14`，`package.json` 的 `packageManager` 是 `bun@1.3.14`。**確認仍是受 CVE-2026-111497 影響的版本**。
- 在 `/app/node_modules` 與 `/app/dist` 中 grep `createBrotliDecompress|brotliDecompress|DecompressionStream`：
  - `/app/dist`：**沒有命中**，應用程式碼本身沒有呼叫。
  - `node_modules` 中真的含 brotli 字串的 runtime 依賴：
    - `undici/lib/interceptor/decompress.js`、`undici/lib/web/fetch/index.js`：`undici` 列在 dependencies，但 `src/` 沒有直接 import。
    - `jsdom/lib/jsdom/browser/resources/decompress-interceptor.js`：`rich-content.server.ts` 只有 `new JSDOM("")`，沒有載入外部資源。
  - 其他命中都在 dev 或 CLI 工具裡：`prisma/build/*`、`@prisma/fetch-engine`、`@electric-sql/pglite`、oxlint、`@types`、TypeScript lib。
  - 結論：主要的 Brotli 暴露面仍是 Bun 內建 fetch 的自動解碼。正式映像確實含 devDependencies，X1 確認成立。

**libxml2 的 Debian 狀態** — **確認有問題**（bookworm 有多個未修補的 CVE）
- 來源：https://security-tracker.debian.org/tracker/source-package/libxml2（WebFetch）。bookworm 目前最新版就是 `2.9.14+dfsg-1.3~deb12u6`，也就是映像裡這一版。
- bookworm 仍是 vulnerable 的有 17 個，其中 16 個標為「no DSA, postponed」。tracker 沒有提供嚴重度。和 SAML 路徑比較相關的有：
  - **CVE-2026-6653**：`xmlParseInternalSubset` 的 use-after-free。這正好是 DTD internal subset 的解析，P1 可以從未登入狀態觸發。
  - CVE-2026-137072、CVE-2026-137067：UAF（2.9.10 起受影響）。CVE-2026-137068：heap UAF。CVE-2026-137073：double free。
  - CVE-2026-86142：heap overflow。CVE-2026-86138：`dict.c` integer overflow。CVE-2026-86140：`valid.c` 的 strcat 問題。CVE-2026-86144：XInclude。
  - 其他：CVE-2026-137082、137075、137074、137069、86143、76781、74860（Python bindings）；CVE-2026-11979 標為 unimportant。
- 判定：Debian 沒有計畫修補 bookworm 的 libxml2，而 P1 讓這些 parser 漏洞可以從網際網路觸發。所以「先驗簽、Buffer 層級拒絕 `<!`，或改用純 JS parser」的優先度應該提高。

---

## 5. 主機與 NAS（SSH，只讀）

### 5.1 K3s VM 111 receiver — **確認有問題**（root、無 hardening、cluster-admin）
```
systemctl cat hsulab-release.service → [Service] Type=oneshot, ExecStart=/opt/hsulab/bin/poll-release.sh,
  TimeoutStartSec=infinity, UMask=0077（沒有 User=，沒有任何 hardening）
hsulab-release.timer → OnBootSec=2min, OnUnitInactiveSec=60s；enabled、active
hsulab-backup@.service → ExecStart=/opt/hsulab/bin/backup.sh %i, Nice/IO 設定；
  hsulab-backup-{hourly,daily}.timer 為 disabled，已改由 K8s CronJob 執行
systemctl show hsulab-release.service → User= Group=（空，即 root）, ProtectSystem=no, ProtectHome=no,
  NoNewPrivileges=no, PrivateTmp=no, CapabilityBoundingSet=全部
sudo kubectl auth whoami → Username system:admin, Groups [system:masters system:authenticated]
  （/etc/rancher/k3s/k3s.yaml，root:root 600；沒有讀取內容）
sha256 /opt/hsulab/bin/{poll,receive}-release.sh == repo deploy/k8s/ 的版本（a914484e…／e73a4fdb…，一致）
```
- receiver 用的是 K3s 的 admin kubeconfig，屬於 `system:masters`，也就是 **cluster-admin**。
- 低風險衛生項目：
  - `/opt/hsulab/bin`、`/opt/hsulab/config` 與其中幾個檔案（`backup.sh`、`images.env`、舊 unit 檔）的擁有者是 uid **501**（從 Mac 複製過來）。主機上沒有 uid 501 的帳號，目前不能利用；但日後若建立 uid 501 的帳號，該帳號就能改寫 root 會執行的腳本，建議改成 `root:root`。
  - `/opt/hsulab/bin` 裡有 `receive-release.sh.pre-*` 等舊版備份檔。
  - 登入帳號 `nckusoc` 屬於 `sudo` 群組，而且 `sudo -n` 可以直接用，所以這把 SSH 金鑰等同 root 加 cluster-admin。

### 5.2 NAS（10.70.0.46）— **確認有問題**
- SSH 設定：`~/.ssh/config.d/nckusoc.conf` 的 `Host hsulab-nas`，使用者 `henry753951`，屬於 administrators 群組；`sudo -n` 可用。
- 容器清單：
```
sudo docker ps -a（只取名稱／映像／狀態）
  fastapi-dls             collinwebdesigns/fastapi-dls:latest  Up 2 days (healthy)
  hsulab-runners-portal-1 hsulab-nas-runner:2.337.0-1          Exited (137) 8 weeks ago
  hsulab-runners-web-1    hsulab-nas-runner:2.337.0-1          Exited (137) 8 weeks ago
```
- runner 容器的設定（`docker inspect --format`，只取 restart、privileged、mounts，沒有讀 env）：
```
  restart=unless-stopped privileged=false
  mounts=/var/run/docker.sock→/var/run/docker.sock; /volume1/hsulab-services→同路徑;
         secrets/runner-{portal,web}-token→/run/secrets/registration-token; persistent/runners/<name>→/runner
```
- 憑證殘留（只列檔名）：
  - `persistent/runners/hsulab-protal/` 與 `persistent/runners/hsulab-web/` 都還有 `.runner`、`.credentials`、`.credentials_rsaparams`。
  - `secrets/runner-portal-token`、`secrets/runner-web-token` 仍在（root 600）。
- 判定：runner 目前**沒有在跑**，但容器、憑證和 GitHub 端的註冊（portal）都還在，可以隨時復活。見緊急第 1 點。
- Portal 使用的 DSM 帳號：`id hsulab_portal_api` → `uid=1032 gid=100(users) groups=100(users),101(administrators)`。**確認是 administrators 群組成員**，與 `docs/NAS-DSM.md:7`「approved dedicated … administrator connector」一致。這是已核准的設計，但符合 B1 的影響放大條件。administrators 群組目前共 8 個成員（只計數）。

### 5.3 Cloudflare → Traefik → Pod 的來源 IP — **確認有問題**（依設定判斷，沒有送偽造流量）
- 實際路徑（沒有 cloudflared Pod，這點與 render 不同）：
  1. 公網 DNS：`hsulab.net`、`portal.hsulab.net` 解析到 `104.21.79.45`、`172.67.141.239`，是 Cloudflare 代理。
  2. Origin：UniFi 把 WAN `140.116.167.101:443` 轉到 `10.70.50.101`（`traefik-apps-wan`，kube-vip，`externalTrafficPolicy: Local`，所以會保留真實 peer IP）。再進入 kube-system Traefik 的 entrypoint `apps-wan`。
  3. Ingress `hsulab-production/hsulab-public`：`router.entrypoints: web,websecure,apps-wan`，**沒有 middleware**，所以沒有 `cloudflare-only` ipAllowList。`coder`、`monitoring` 與 `umami-public` 則有掛 `cloudflare-only`。
  4. kube-system Traefik 的 `apps-wan`／`web`／`websecure` 都設定 `forwardedHeaders.trustedIPs=<Cloudflare IP ranges>`。
  5. 接著進 Pod sidecar Traefik（`trustedips=10.42.0.0/16`），再由 `127.0.0.1` 轉給 app。
- Traefik 對各 header 的處理：
  - `X-Forwarded-For`：若 peer 是 Cloudflare 網段，就保留並附加；若 peer 不是 Cloudflare（直連 origin，或從 LAN／VPN 經 `.100`），Traefik 會**移除用戶端自帶的值**，改成 peer IP。sidecar 信任 10.42/16，所以會保留 kube-system Traefik 送來的 XFF。
  - `cf-connecting-ip`：**Traefik 完全不處理**，兩層都原樣轉送。
- App 端：
  - Portal `apps/api/src/lib/device.ts:18-31`：peer 是 `TRUSTED_PROXY_IPS`（sidecar 的 127.0.0.1）時，**優先採用 `cf-connecting-ip`**，其次才用 XFF 最後一段。
  - Web `deploy/server.mjs:10-24`：peer 在 `TRUSTED_PROXY_IPS` 時，直接把 `cf-connecting-ip` 當成 `request.ip`。
  - `TRUSTED_PROXY_IPS` 的實際值沒有讀，因為它是 Secret key。
- 結論：
  - 經 Cloudflare 的請求：Cloudflare 會覆寫 `cf-connecting-ip`，所以值是可信的。
  - **直連 origin**（`--resolve hsulab.net:443:140.116.167.101`）或從 LAN／VPN 進入時：用戶端可以任意指定 `cf-connecting-ip`，Portal 與 Web 都會採信。影響：
    - Portal 寄碼與重驗等來源限流可以靠輪換假 IP 繞過；session 與稽核紀錄的 IP 也可以被汙染。
    - Web `act` 端點的限流（修補後改用 `request.ip`）同樣可以被繞過。
  - XFF 本身沒有問題，用戶端自帶的值會被 Traefik 清掉。
- 建議（未實作）：在 `hsulab-public` 加上 `cloudflare-only`，但要注意 `web`／`websecure` 的 LAN 使用者會因此被擋。或者在 kube-system Traefik 或 sidecar 用 headers middleware，對非 Cloudflare 來源移除 `cf-connecting-ip`。或者讓 app 只在 XFF 的上一跳是 Cloudflare 網段時，才採用 `cf-connecting-ip`。
- 參考：`*.apps.hsulab.net` 是 DNS-only，本來就直連 origin，閘道路由的來源 IP 也有相同問題。

---

## 6. 正式 DB 唯讀查詢（Portal）

所有查詢都在 `portal-postgres-0` 執行，`BEGIN READ ONLY; … ROLLBACK;`，只輸出彙總或設定欄位。

### 6.1 SAML SP — **已確認**（目前沒有 SP）
```
SELECT … FROM "Application" a LEFT JOIN "ApplicationSso" s … WHERE a.type='SAML' → 0 rows
SELECT count(*) FROM "SamlRequest" WHERE "createdAt" > now()-'30 days' → 0
```
- 正式環境**沒有任何 SAML SP**，`portal-runtime` 裡也沒有靜態的 SAML 設定 key。
- 程式碼已經在 IdP 設 `wantAuthnRequestsSigned: true`，並要求 SP metadata 宣告會簽章（`saml.ts:135,148`）。
- 結論：改成「先驗簽再解析」**不會影響任何現有 SP**，可以直接改。但只要 `/sso/<slug>` 對未知 slug 的處理仍會先解析 XML，P1 的攻擊面就還在。

### 6.2 閘道 upstream — **確認有問題**
```
SELECT cidr FROM "UpstreamNetwork" → 0 rows（沒有核准的 CIDR 清單）
AppRoute（全部 WAN）：
  example  http  10.43.168.41:8080 (hsulab-production/portal-gateway-example)  SSO_ROLES  admin 擁有
  grafana  http  10.43.240.229:80  (monitoring/kube-stack-prometheus-grafana)  PUBLIC     成員擁有
  pve      https 10.70.1.10:8006   (PVE)  upstreamInsecure=true                SSO_ROLES  成員擁有，1 條角色規則
AppRouteRule → 0 rows（沒有子路徑規則，所以不存在「預設公開、子路徑較嚴」的繞過問題）
有效的 GatewaySession：15
```
- `UpstreamNetwork` 是空的，正式環境靠 `GATEWAY_ALLOW_ANY_UPSTREAM`（key 存在，值沒有讀）放行任意 upstream，與 README 記載一致。
- 已核准並上線的 upstream **涵蓋 PVE `10.70.1.10:8006`**，而且是 WAN。沒有 NAS `10.70.0.46`，也沒有 K3s API。
- ClusterIP 也可以當 upstream，等於繞過了 `monitoring` 的 `cloudflare-only`。
- 見緊急第 3、4 點。

### 6.3 成員自建的 OIDC client — **確認存在**（2 個）
```
SELECT type, ownerId IS NOT NULL, enabled, count(*) FROM "Application" WHERE type IN ('OIDC','SAML','FORWARD_AUTH') …
  OIDC         first-party(owner null)  enabled=f  1
  OIDC         first-party              enabled=t  2
  OIDC         成員擁有                 enabled=t  2
  FORWARD_AUTH first-party              enabled=t  1
  FORWARD_AUTH 成員擁有                 enabled=t  1
```
- 有 2 個啟用中的成員自建 OIDC client，另有 1 個成員擁有的 forward-auth 應用。
- 這些都適用 P7「不顯示同意頁」的情境。`OIDC_CLIENTS_JSON` 的靜態 client 沒有計入，因為那是 Secret 值。

### 6.4 永不到期的 access token — **已確認：0**
```
SELECT kind, count(*) FILTER (WHERE "expiresAt" IS NULL AND "revokedAt" IS NULL) … FROM "AccessToken" GROUP BY kind → 0 rows
```
- 目前沒有任何 access token（PERSONAL 或 SERVICE 都沒有），所以 P10 目前沒有實際暴露。

---

## 附：本次沒做或無法做的事
- GitHub 的 org runner、org rulesets、org Actions policy、GHCR 的 visibility 與 write 權限：token 缺 `admin:org`／`read:packages` scope。需使用者執行 `gh auth refresh -h github.com -s admin:org,read:packages` 後再查。
- 本機 `docker pull` 正式映像同樣因缺 `read:packages` 失敗，已改用節點上執行中容器的唯讀 rootfs 檢查。
- 從叢集內實測 NetworkPolicy 連線、對 origin 實測 `cf-connecting-ip` 偽造：會產生測試流量，依規則沒有做。
- Cloudflare 的 WAF 與 rate limit 規則：沒有 Cloudflare API 存取權，沒有查。

---

## 已備妥、尚未執行（2026-11-28）

主 session 轉達「使用者已核准」以下正式環境變更。依本代理的規則，其他代理轉達的核准不能當作使用者本人的同意；而且這些動作會刪除資料或改變正式環境，大多無法還原。所以本代理**沒有執行任何一項**，只把指令與變更準備到可以直接執行。請由已取得使用者同意的主 session 執行，或由使用者本人執行。

PVE 路由（`pve.apps.hsulab.net`）依使用者說明是刻意設定，不在處理範圍內。

### 1. 清除 NAS runner（未執行）

先列出要刪的東西（唯讀，已查過，見 5.2），再依序執行：

```sh
# GitHub：移除仍在註冊的 runner（web 的已在 02:41Z 前消失）
gh api -X DELETE repos/ncku-hsulab/hsulab-portal/actions/runners/21
gh api repos/ncku-hsulab/hsulab-portal/actions/runners --jq .total_count   # 預期 0
gh api repos/ncku-hsulab/hsulab-web/actions/runners --jq .total_count      # 預期 0
# org 層級需要 admin:org scope：gh auth refresh -h github.com -s admin:org，之後再查 orgs/ncku-hsulab/actions/runners

# NAS（ssh hsulab-nas）：只動這兩個已停止的容器與它們的檔案
D=/usr/local/bin/docker
sudo $D inspect -f '{{.Name}} {{.State.Status}}' hsulab-runners-portal-1 hsulab-runners-web-1   # 兩個都必須是 exited
sudo $D rm hsulab-runners-portal-1 hsulab-runners-web-1          # 不加 -f，萬一在跑就會失敗
sudo $D image rm hsulab-nas-runner:2.337.0-1
sudo rm -rf /volume1/hsulab-services/persistent/runners/hsulab-protal \
            /volume1/hsulab-services/persistent/runners/hsulab-web
sudo rm -f /volume1/hsulab-services/secrets/runner-portal-token /volume1/hsulab-services/secrets/runner-web-token
sudo $D ps -a --format '{{.Names}}' | grep -i runner || echo "no runner containers"
```

- 如果要保留取證副本，先 `sudo tar czf /volume1/<管理員資料夾>/runner-evidence-$(date +%Y%m%d).tgz` 這些路徑。但副本本身含有 runner 憑證，用完必須刪除。
- 容器刪除後，`unless-stopped` 就沒有可以重啟的對象了。
- `deploy/nas/runners.yaml` 與 `deploy/nas/runner.sh` 仍在 repo 裡，建議另外刪除或標為已停用，避免日後被誤用重新部署。

### 2. Grafana 匿名存取（未執行）

**變更內容**
- `manifests/monitoring/helm/kube-stack-prometheus/values.yaml`：把 `auth.anonymous.enabled` 改成 `false`，並移除 `org_name`、`org_role`。完整 diff 在 `docs/security-review-2026-11-28/infra-wan-security.patch`（對 infra-wan 用 `git apply -p1`） 的最後一段，對象是 infra-wan 的 origin/main。
- 已確認目前 `helm get values kube-stack-prometheus -n monitoring` 與 origin/main 的 values.yaml **完全相同**，所以 upgrade 只會改這一項。

**套用步驟**
1. 備份目前的 values：`helm get values … -o yaml > ~/kube-stack-prometheus.values.pre-sec-20261128.yaml`。
2. 執行 upgrade：
   ```sh
   helm upgrade kube-stack-prometheus oci://ghcr.io/prometheus-community/charts/kube-prometheus-stack \
     --version 83.6.0 -n monitoring -f manifests/monitoring/helm/kube-stack-prometheus/values.yaml --wait=hookOnly
   ```
   - 目前是 revision 17、chart `kube-prometheus-stack-83.6.0`。叢集與本機都沒有設定 helm repo，所以假設先前用的是 OCI 來源；請先以先前的方式確認 chart 來源。
3. 事後以 `helm get values` 比對，並確認 grafana Pod 已經 rollout。
4. 驗證（沒有偽造 header）：未登入時執行 `curl -s -o /dev/null -w '%{http_code} %{redirect_url}' https://grafana.apps.hsulab.net/api/search`，預期回 401；首頁預期 302 到 `/login`。
5. commit 到 infra-wan main，訊息例如「Turn off anonymous Grafana viewing」，結尾加 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。

**注意**
- 這會推翻 2026-11-27 的 commit `43e38d6`（「Fix … anonymous viewing」）。
- infra-wan 的本機 checkout 目前在 `keep-pve-tunnel` branch，落後 origin 1 個 commit。請在 main 上提交，不要在那個 branch 上。

**閘道路由 `grafana` 從 PUBLIC 改成 SSO**
- 沒有可用的官方路徑：Portal admin API 需要管理員 session，本代理沒有這個憑證，不應自行取得；直接改 DB 又違反「只走 API/UI」的要求。
- 因此**停在這裡**：請使用者在 Portal 的「應用路由」UI 把 `grafana` 的存取改成「需要 HsuLab 登入」。
- 單獨關掉匿名存取後，Grafana 已經必須登入（它自己的 OAuth 走 Portal），所以這一步屬於縱深防禦。

### 3. 偽造 `cf-connecting-ip`（未執行）

**做法：依 entrypoint 拆成兩個 Ingress**
- `hsulab-public-wan`（只掛 `apps-wan`）：加上 `hsulab-public-cloudflare-only` ipAllowList，內容是 Cloudflare 公布的 22 個網段，與 `umami-cloudflare-only` 及 Traefik 的 `forwardedHeaders.trustedIPs` 相同。
- `hsulab-public`（只掛 `web`、`websecure`，給 LAN／VPN 使用）：加上 `hsulab-lan-strip-cf-ip` headers middleware，用 `CF-Connecting-IP: ""` 移除這個 header。
- 檔案：`clusters/lab/apps/hsulab-public/{ingress.yaml,middlewares.yaml,kustomization.yaml,README.md}`。完整 diff 在 `docs/security-review-2026-11-28/infra-wan-security.patch`（對 infra-wan 用 `git apply -p1`），YAML 已驗證可解析。

**為什麼這樣選**
- 這條路徑上**沒有 cloudflared**：`hsulab.net` 是 Cloudflare 代理，Cloudflare edge 直接連 WAN 140.116.167.101:443，再進 `apps-wan`。所以「只允許 Cloudflare 網段」不會擋到正常流量，而且 Cloudflare 會覆寫 `cf-connecting-ip`。
- 如果在所有入口都移除 `cf-connecting-ip`，經 Cloudflare 的請求會退回用 XFF 的最後一跳，也就是 Cloudflare edge 的 IP，限流就失效了。所以 WAN 端用 allowlist，LAN 端用 strip。
- LAN 端的 XFF：來源不在 trustedIPs 內時，Traefik 本來就會重寫成真實 peer，所以 strip 之後 app 拿到的是真實的 LAN 位址。
- 已確認 repo 裡沒有其他服務直接以 origin IP 存取 hsulab.net。WARP override 只針對 `*.apps` 這類直連 140.116.167.101 的流量，hsulab.net 會解析到 Cloudflare。

**套用**
- `hsulab-public` 由 Flux（`hsulab-infra` main，`./clusters/lab`，`prune: true`）管理，所以要改 repo 再 push 到 main，讓 Flux 套用。不要直接 `kubectl apply`，否則會被 Flux 回復。
- `portal/deploy/k8s/render.mjs` 不產生這個 Ingress，不需要改。

**驗證**
- `curl -fsS https://hsulab.net/healthz`、`curl -fsS https://portal.hsulab.net/health` 都要是 200。
- `kubectl -n hsulab-production get ingress hsulab-public hsulab-public-wan`，並看 Traefik log 有沒有 middleware 錯誤。

**回退**：`git revert` 這個 commit 再 push。

### 4. DB 角色（已演練，未切換）

見 [DB-ROLES.md](DB-ROLES.md)。
- 在本機的 Postgres 17.11 上，以正式環境的 schema 複本演練通過：兩支待套用的真實 migration 都能以新角色執行，危險操作全部被拒。
- **正式 DB 沒有建立任何角色**。
- 原本提議在正式 Pod 內建立暫時複本來演練，本次沒有採用，因為那會在正式 instance 上寫入，也會複製個資；改用本機 schema-only 演練。
- `hsulab_bootstrap` 是 Portal 叢集的 oid 10 initdb superuser，不是做到一半的降權。


## 已處理（2026-11-28，使用者在對話中核准，由主 session 執行）

1. **NAS runner**：`gh api -X DELETE repos/ncku-hsulab/hsulab-portal/actions/runners/21` 成功；兩個 repo 的 runner 數皆為 0。NAS 上 `hsulab-runners-portal-1`、`hsulab-runners-web-1`（皆 exited）已 `docker rm`，映像 `hsulab-nas-runner:2.337.0-1` 已刪，`persistent/runners/` 下兩個工作目錄與 `secrets/runner-*-token` 已刪除，`docker ps -a` 已無 runner 容器。org 層級清單仍待 `admin:org` scope。`deploy/nas/runners.yaml`、`runner.sh` 尚未從 repo 移除。
2. **Grafana 匿名存取關閉**：hsulab-infra `adce0ff`（values.yaml `auth.anonymous.enabled: false`）；`helm upgrade`（OCI kube-prometheus-stack 83.6.0，`--wait=hookOnly`）exit 0，舊 values 備份在節點 `/root/kube-stack-prometheus.values.pre-sec-20261128.yaml`。驗證：未登入 `GET /api/search` → 401；首頁 → 302 `/login`。閘道路由 `grafana` 仍為 PUBLIC，可由使用者在 Portal UI 改為需登入（縱深防禦）。
3. **偽造 cf-connecting-ip**：hsulab-infra `adce0ff`，`hsulab-public-wan`（apps-wan，只允許 Cloudflare 網段）與 `hsulab-public`（web/websecure，移除 CF-Connecting-IP）。`traefik-apps-wan` 的 externalTrafficPolicy 為 Local，Umami 以同樣 allowlist 經 Cloudflare 回 200，已先確認不會擋正常流量。驗證：經 Cloudflare `hsulab.net/healthz`、`portal.hsulab.net/health`、`/zh` 皆 200；直連 origin（`--resolve …:140.116.167.101`，未帶偽造標頭）回 403。
4. **PVE 路由**：使用者表示為刻意設定，未變更。
5. **DB 角色**：依 DB-ROLES.md，將隨下次發布切換。

### DB 角色切換（2026-11-28 03:21–03:22 UTC+8，已執行）

- 在 web v0.1.41、portal v0.1.49 上線後依 DB-ROLES.md 執行。
- web：建立 `hsulab_web_app`（非 superuser）並轉移 DB 與 `public` 擁有權；`web-runtime.DATABASE_URL` 改用新角色，`web`、`booking-expiry` 輪流重啟。切換前以新角色驗證可讀 `_prisma_migrations`（`rolsuper=f`）。切換後 app 連線全部是 `hsulab_web_app`；`umami` 不受影響。
- portal：建立 `hsulab_portal_app`，從 `hsulab_bootstrap`、`hsulab_portal` 轉移擁有權；`portal-runtime.DATABASE_URL` 改用新角色，`portal` 輪流重啟。舊 Pod 結束後 app 連線全部是 `hsulab_portal_app`。
- 切換期間每秒檢查 `hsulab.net/healthz`、`/zh`、`portal.hsulab.net/health`，無任何失敗；web 與 portal api 日誌無 permission 錯誤。
- Secret 備份：節點 `/opt/hsulab/state/web-runtime.pre-dbrole-202611280321.json`、`portal-runtime.pre-dbrole-202611280322.json`（root 600），回退方式見 DB-ROLES.md §5.4。
- 待辦：`restore-migration.sh`／README 補「還原到新叢集前先建立 `hsulab_*_app` 角色」；下次發布時確認 migration Job 以新角色成功。
