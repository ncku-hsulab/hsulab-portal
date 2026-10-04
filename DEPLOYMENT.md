# Production release deployment

2026-10-04 使用者改指定正式部署到 PVE `10.70.1.10` 內部 K3s（VM 111，`10.70.50.1`）。GitHub hosted runner 與 Bun／BuildKit cache 不變；經既有 Access SSH、NAS 固定專案 bridge 呼叫 K8s 停寫備份／Prisma migration／immutable image 更新。主 PostgreSQL 17 與私有 RustFS 在 PVE 專用持久磁碟，NAS `10.70.0.46` 保存每小時 DB 與每日完整加密副本。沿用 `hsulab-nas-tunnel` 名稱，但兩個 connector 已在 K8s，入口經 Traefik sidecar 與 NetworkPolicy，應用只信任 loopback 代理才還原訪客 IP。兩個 app 網域不再使用 UDM 或 NAS 應用原點；其他路由保留。實際架構、限制與復原見 [K8s 部署](deploy/k8s/README.md)。


## Release and operations

The current topology, persistent layout, restricted SSH receiver, backup schedule and restore limitations are maintained in [deploy/k8s/README.md](deploy/k8s/README.md). The files under deploy/nas retain the old deployment implementation for deliberate recovery; they are not the active production origin. Do not restart the old NAS writers or connector during normal operation.

From a clean checkout pushed to origin/main, wait for exact-commit CI and choose an unused version:

```sh
./release.sh vMAJOR.MINOR.PATCH --dry-run
./release.sh vMAJOR.MINOR.PATCH
```

Both workflows use PRODUCTION_DEPLOY_ENABLED and immutable GHCR digests. The legacy nas GitHub environment contains only the existing Access/restricted-SSH bridge credentials. Image builds use hosted runners and Bun/BuildKit caches. A successful release must include the K8s deploy job, not only published images; A backup failure before migration resumes the unchanged release; migration/update failure requires review. Neither path restores a database automatically.

## Outgoing mail — Cloudflare Free (2026-10-02)

The approved sender is `noreply@hsulab.net`. Cloudflare allows free Worker sends to individually verified destination addresses, including accounts that only have Email Routing. Arbitrary unverified recipients require Workers Paid. Each new member must complete both Cloudflare's destination verification and Portal's independent account email verification. Adding an address does not activate a Portal account. [Official pricing](https://developers.cloudflare.com/email-service/platform/pricing/).

`apps/mail-worker/wrangler.jsonc` owns the `hsulab-mail` Worker in HSU Lab account `9ecfc808088cd452a8f21213a5f5910b`. Its endpoint is `https://hsulab-mail.hsulab000.workers.dev/send`. A live health/authentication/allowlist check has passed; both designated addresses are Verified. A real Free send to nm6154041@gs.ncku.edu.tw returned 202 with a message ID; recipient inbox placement and authentication headers remain unverified. The old hsulab-site Worker remains available for rollback; its apex custom domain is detached only after the NAS website passes health checks. Other existing services are preserved.

K8s applications only need outbound HTTPS. No SMTP server, inbound SMTP port, NAS public A record, external VPS or NCKU PTR is needed for this route. The prepared, never-enabled Postfix configuration was removed after the Free decision. Existing Email Routing DNS records were preserved. Validate SPF/DKIM/DMARC alignment from a received message before claiming deliverability; no system can promise that every recipient classifies all mail as inbox mail.

Portal uses `MAIL_WORKER_URL=https://hsulab-mail.hsulab000.workers.dev/send` and its own `MAIL_WORKER_TOKEN`; remove `SMTP_URL` when selecting the Worker. Keep local Mailpit SMTP unchanged for development. The website's notification worker uses its independent token and the same endpoint; implementation of that worker and durable retry/receipt states remains in the release checklist.

The two random tokens are stored as Cloudflare secrets `PORTAL_TOKEN` and `WEBSITE_TOKEN`. The private local operator copy is `secrets/mail-worker.json`, mode 600, ignored by Git and Docker. Copy each token only to its corresponding K8s runtime Secret and private runtime-secrets.json, restrict and back up those files, and revoke each token independently when needed. Never use the Workers deployment API token as the application mail token. Local `.dev.vars` uses separate dummy tokens and simulated sending; it is excluded from Git and Docker.

The Worker requires POST JSON, accepts only `to`, `subject`, and `text`, fixes the sender, bounds request size and content, rejects header injection and unlisted recipients, and uses separate application tokens. Logs omit email addresses, content and verification codes. A native rate-limit binding bounds bursts per application at each Cloudflare location; it is not an exact global budget. Durable NAS outboxes must enforce exact daily and recipient budgets. A 202 response only means Cloudflare accepted the message; network failures around acceptance can cause duplicate delivery when a caller retries, since this bridge has no provider idempotency guarantee.

Commands from this repository (Bun 1.3.14, Node 24.20.0, local Wrangler 4.146.0):

```sh
mise exec -- bun install --frozen-lockfile
mise exec -- bun run mail:check
mise exec -- bun run mail:dev
# Requires an authorized Cloudflare CLI session or a scoped deployment token:
mise exec -- bun run mail:deploy
mise exec -- bunx --no-install wrangler email routing addresses list --config apps/mail-worker/wrangler.jsonc
# For a new, approved member only; this sends Cloudflare's destination verification email:
mise exec -- bunx --no-install wrangler email routing addresses create member@example.org --config apps/mail-worker/wrangler.jsonc
```

After the new member verifies the destination, add the exact address to both the binding's `allowed_destination_addresses` and `vars.ALLOWED_RECIPIENTS`, then check and deploy the Worker. Do not bypass destination verification or automatically allow every public booking address.

Portal's release workflow includes a gated `mail` deployment job with the same Bun lockfile cache. GitHub environment `cloudflare-mail` accepts only `v*` tags and now stores `CLOUDFLARE_MAIL_API_TOKEN`; repository variable `MAIL_WORKER_DEPLOY_ENABLED=true`. The user explicitly approved token creation on 2026-10-03. Both Workers were deployed successfully with that token through the locked local Wrangler version. Their `/health` endpoints return 200 and anonymous `/mail/mailboxes` returns 401. The inbound Worker has cron `17 * * * *`. Portal v0.1.2 was queued before the gate was enabled, so its mail job was skipped; Portal v0.1.3 completed its first Actions mail job successfully in [37200999562](https://github.com/ncku-hsulab/hsulab-protal/actions/runs/37200999562), deploying outgoing version f2dcb48d-2c9f-4a8c-ae7a-d843e0f674d4 and inbound version 5d7c8371-851f-435f-93f2-d2bb05a32e0d. This is deployment evidence; actual receipt remains separate.

The approved token `hsulab-protal-mail-actions` grants HSU Lab account-wide Workers Scripts: Edit and expires 2027-10-04. It has no DNS, zone, Access, or token-management permissions. The protected operator copy is ignored by Git and Docker; runtime application tokens remain independent. Prefer a per-Worker Editor token when the account's provisioning interface supports it. Cloudflare's [Workers authorization documentation](https://developers.cloudflare.com/workers/authorization/workers/) and [account-owned token instructions](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) describe those narrower alternatives.

Store the token through an interactive terminal prompt, never in chat, Git, a shell argument or a workflow file:

```sh
gh secret set CLOUDFLARE_MAIL_API_TOKEN --repo ncku-hsulab/hsulab-protal --env cloudflare-mail
gh secret list --repo ncku-hsulab/hsulab-protal --env cloudflare-mail
```

The approved token passed the Cloudflare active-token check and deployed outgoing version `fa53aef0-0975-49f9-b723-731b1a3948ea` and inbound version `454fff53-f6fa-4265-a80a-4b54894fc398`. Existing application secrets are retained by `secrets.required`; they are not stored in GitHub. Record the first completed Actions mail job separately from NAS deployment and actual email delivery. K8s deployment remains independently gated by `PRODUCTION_DEPLOY_ENABLED`.

## DSM and Time Machine

The public DSM URL https://nas.hsulab.net/#/signin rendered its sign-in form in the browser. This confirms availability at the observed time, not the cause of an earlier white screen. Its existing UDM route is preserved.

Time Machine was stopped with the user's approval. A later restart did not begin: `tmutil destinationinfo` reports no configured destinations and AutoBackup is off. This deployment did not remove a destination. Restoring the original NAS destination requires the user's pending choice. Do not claim backup has resumed or silently recreate its configuration.
