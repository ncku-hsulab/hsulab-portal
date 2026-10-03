# NAS release deployment

Targets: private repositories `ncku-hsulab/hsulab-web` and `ncku-hsulab/hsulab-protal`, Synology NAS `10.70.0.46`, domains `hsulab.net` and `protal.hsulab.net`. The `protal` spelling is intentional.

Both repositories use Bun 1.3.14 and frozen `bun.lock` installs. The website builds and serves SSR with Bun. Portal's existing OIDC/SAML service stays on Node 24.20.0: oidc-provider reports Bun as an unsupported runtime. Website tests using Node module hooks also retain Node. These compatibility paths are explicit, not a claim of an all-Bun runtime.

## Release

From either repository, choose a new unused version. Website has released v0.1.1 and Portal v0.1.2; the examples use v0.1.3:

```sh
./release.sh v0.1.3 --dry-run
./release.sh v0.1.3
```

The script requires a clean, committed checkout already pushed to `origin/main`, fetches existing tags, then checks that the latest `main` push CI run for that exact commit completed successfully. Missing, pending, failed or unavailable CI blocks publication. It reuses that GitHub result instead of reinstalling dependencies or rerunning local checks/builds; `--dry-run` performs the same read-only gates without creating a tag or release. The annotated tag is pinned to the verified commit. Actions checks the same exact-commit CI result and builds the release images; it does not rerun the CI suite. If release publication fails after tag push, retry `gh release create v0.1.3 --verify-tag --generate-notes`; do not create or move the tag again. Versions must be new `vMAJOR.MINOR.PATCH` tags. Publishing a release through GitHub also triggers this pipeline.

Actions runs CI against isolated PostgreSQL, builds Linux/amd64 images on GitHub-hosted runners and pushes to GHCR. Bun's download cache is keyed by runtime and lockfile; BuildKit's GitHub cache is scoped per image. Deployment consumes the build's exact digest, never `latest`. Prereleases build images but do not deploy. As requested on 2026-10-03, deployment also runs on GitHub-hosted `ubuntu-latest`. It sends the version, immutable image digests and short-lived GHCR job token over restricted SSH to the NAS. The NAS keeps the trusted Compose files and performs the existing backup/migration/health sequence. The former NAS runner containers are stopped. Action dependencies are pinned to commit SHAs.

`NAS_DEPLOY_ENABLED` must equal `true` in each GitHub repository before deployments are queued. Leave it disabled until the NAS services, restricted SSH credentials and actual hosted-runner connection are verified. The `nas` environment is used for deployment records. Publishing alone is not evidence that the NAS updated: inspect the Actions deploy job and NAS health.

## Persistent layout

```text
/volume1/hsulab-services/
  settings.env                     non-secret deployment settings
  secrets/                         mode 700; individual files mode 600
    infra.env                      database and S3 credentials
    hsulab-web.env                 website runtime configuration
    hsulab-protal.env              Portal runtime configuration and persistent signing keys
    tunnel-token                   Cloudflare token, never a GitHub secret
  persistent/
    hsulab-web/postgresql/17/
    hsulab-web/s3/
    hsulab-protal/postgresql/17/
    hsulab-protal/s3/
  backups/<repository>/<UTC timestamp>-<version>/
  releases/<repository>/<version>/  compose, exact image digests, deployment timestamp
  state/                           last successful version and previous version
  config/                          infrastructure, Traefik and root-owned app Compose files
    hsulab-web.yaml
    hsulab-protal.yaml
  bin/deploy.sh                    trusted backup/migration deployment entry point
  bin/receive-release.sh           SSH forced-command receiver
```

Database and S3 volumes are external Docker volumes named `hsulab-web-postgresql-17-DO-NOT-DELETE`, `hsulab-protal-postgresql-17-DO-NOT-DELETE`, `hsulab-web-s3-DO-NOT-DELETE`, and `hsulab-protal-s3-DO-NOT-DELETE`. Their local driver binds the explicit NAS directories above. Compose does not own their lifecycle; `down -v` does not delete these external volumes. No release script invokes `down`, `prune` or data deletion. Names and labels do not prevent a NAS administrator from deleting files; configure a DSM shared folder/snapshot policy for this directory and keep an independent backup. Database dumps and S3 archives on the same NAS are useful recovery points, not disaster recovery.

## First setup

1. Inventory existing NAS containers, routes, networks and volumes with administrator access. Confirm the proposed `172.29.46.0/24` and `172.29.47.0/29` do not overlap. Adjust `deploy/nas/settings.env.example` if necessary. Do not reuse or move unrelated NAS data.
2. Create the dedicated storage root and private secrets directory. Copy the settings and infra templates and fill unique random credentials. Settings are sourced by shell scripts, so keep them trusted and use shell-safe values; random hex works for database/S3 credentials. Store application configuration from each repository's `.env.example` separately. Set website `DATABASE_URL` to `postgresql://hsulab_web:<password>@hsulab-web-postgres:5432/hsulab_web`, S3 endpoint to `http://hsulab-web-s3:9000`, bucket to `hsulab-web-media`, origin to `https://hsulab.net`, and Portal link to `https://protal.hsulab.net`. Set Portal database to `postgresql://hsulab_protal:<password>@hsulab-protal-postgres:5432/hsulab_protal`, public origin and OIDC issuer to `https://protal.hsulab.net`. Set Portal S3 endpoint to `http://hsulab-protal-s3:9000`, bucket to `hsulab-protal-application-icons`, region to `us-east-1`, path-style to `true`, and runtime S3 credentials to the independent `PORTAL_S3_ACCESS_KEY_ID` / `PORTAL_S3_SECRET_ACCESS_KEY` from infra.env. Keep both RustFS services on their own private data networks; neither publishes a host port or console.
3. Generate new persistent OTP/session/MFA/OIDC keys for this deployment. OIDC needs a private JWKS, storage key, cookie keys and exact website confidential client callback `https://hsulab.net/auth/callback`. Keep the matching client secret in each application env file. Do not copy development secrets or rotate keys on every release. Register the website application/roles through the existing Portal management flow; static OIDC client configuration alone does not grant application access. Initial admin identity, the mail Worker credentials and real OAuth applications require the user's actual configuration. No sample users or Mailpit are deployed.
4. Copy `deploy/nas/` to a private NAS setup directory and run `sudo bash setup.sh`. This installs infrastructure and the trusted deployment script. It refuses a pre-existing persistent volume pointing to a different path. RustFS storage is assigned to its container UID 10001. All application/data ports stay private; Traefik has no LAN host-port mapping and accepts only the NAS tunnel container at `172.29.47.3/32`.
5. Use the remotely managed **hsulab-nas-tunnel** (`b80a2370-5280-4c46-aafc-7489fabb6c82`). Set `TUNNEL_MODE=nas` and keep the NAS cloudflared token file root-owned mode 600. Route both `hsulab.net` and `protal.hsulab.net` to `http://traefik:8080`; proxied CNAMEs target `b80a2370-5280-4c46-aafc-7489fabb6c82.cfargotunnel.com`. The connector and Traefik share only the private edge network. Applications trust the separate private Traefik socket peer before reading `CF-Connecting-IP`; headers from other peers are ignored. Verify application health before detaching the old apex Worker custom domain and changing public DNS. Withdraw only the two previous app routes from `lab-udm-tunnel`; preserve `nas.hsulab.net`, `assets.hsulab.net`, WARP routes and its 404 fallback. Never point DNS at the NCKU public IP or publish S3/database/application ports. The legacy `udm.yaml` is retained for rollback and is not loaded by this deployment.
6. Install each repository's reviewed `deploy/compose.yaml` as the corresponding root-owned `config/hsulab-web.yaml` or `config/hsulab-protal.yaml`. Install `receive-release.sh` with mode 700. Generate a separate deployment SSH key for each private repo; append only the public key to Henry's existing authorized_keys, preserving his normal operator key. Prefix each deployment key with `from="172.29.47.3/32",restrict,command="sudo -n /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin /volume1/hsulab-services/bin/receive-release.sh hsulab-web"` (use `hsulab-protal` for the other key). This requires the already-authorized noninteractive sudo setup. These keys cannot open a shell, upload arbitrary Compose, forward ports or deploy the other project. App images still receive their own runtime secrets, so trust release writers and protect the `nas` GitHub environment.
7. Each repo has separate `NAS_SSH_KEY`, verified `NAS_SSH_KNOWN_HOSTS` (alias `hsulab-deploy`), `NAS_SSH_CONFIG`, `NAS_ACCESS_CLIENT_ID` and `NAS_ACCESS_CLIENT_SECRET`. The SSH hostname is `deploy.hsulab.net` on the new NAS tunnel, behind a hidden Access application accepting only those two deployment service tokens. Each token is excluded from the existing broad WARP/other-application policy. cloudflared Access SSH runs through a pinned Docker ProxyCommand; the tunnel origin enforces the Access audience. The workflow uses strict host-key checking, batch mode and the supplied restricted key. NCKU requires no Internet inbound connection or WARP enrollment by CI. Do not reuse these tokens for other apps.
8. Stop the old `runners.yaml` services; preserve their state until the hosted connection is accepted. With the restricted key, send `check\n` over SSH to verify the receiver without running Docker or migrations. Verify data services are healthy, then enable `NAS_DEPLOY_ENABLED` and inspect one actual release deployment. Compose updates require an operator to review and reinstall the fixed NAS file; normal releases automatically update images and database migrations.

Create the actual initial admin using `bootstrap --website-admin` only after database migration and mail setup; explicitly add `--add-admin` when adding the second administrator. The default empty-database check, creation and audit commit in one Serializable transaction; concurrent initial bootstraps allow only one success and never fall back to adding an administrator. These flags create pending accounts with independent `admin` and `website:admin` roles. Existing security acceptance gaps in README/REQUIREMENTS remain; CI/CD does not close them.

### Initial website member bindings

The website OIDC application must allow `website:member`, `website:editor`, and `website:admin`; global `member`/`admin` rules do not assign website permissions. Read each newly created immutable User ID from the correct Portal database, then run the host-operator command in the website container with its configured environment:

```sh
bun deploy/bootstrap-member.ts https://protal.hsulab.net USER_ID_FROM_PORTAL '徐禕佑'
bun deploy/bootstrap-member.ts https://protal.hsulab.net SECOND_USER_ID_FROM_PORTAL '張宏宇'
```

Replace the placeholders with the verified IDs. Do not reuse development UUIDs or identify the account by an email guess. This command creates a hidden Member containing only the supplied name and exact issuer/subject; it writes an operator audit, is repeatable for that same binding/name, and refuses to overwrite another name. It does not activate the central account, publish an academic profile, or read the Portal database from the website. Browser login remains blocked until the owner completes Portal email verification. SMTP/Cloudflare recipient verification and Portal account verification are separate.

## Update and recovery

Deployment serializes updates on this NAS, pulls immutable images, stops the application's writers, writes and lists a PostgreSQL custom-format dump, and stops that project’s RustFS while archiving its separate data directory. It restarts storage, runs `prisma migrate deploy`, starts the new app with Compose health checks, verifies database connectivity, then records success. A backup failure restarts the existing app; a migration or health failure leaves the app stopped and preserves the last successful version record. Inspect failed migration state before proceeding.

Rolling an image back does not reverse schema changes. Restore/repair migrations explicitly during maintenance; never automatically restore a database over new writes. Backups, runtime signing keys, role/application setup and S3 must be included in the recovery plan. The runnable `bun deploy/nas/check-deploy.mjs` checks command ordering and failure-state handling with a fake Docker daemon; it does not prove real NAS migration, restore, external IP forwarding or Tunnel reachability.

### Isolated database and S3 restore rehearsal

With both repositories checked out as sibling `portal/` and `website/` directories, their frozen dependencies installed, and local Docker running:

```sh
cd /path/to/lab-website/portal
mise exec -- bun deploy/nas/check-restore.mjs
```

This creates fresh PostgreSQL/RustFS containers and uniquely named test volumes with synthetic data and random credentials. It applies each repository's real migrations, dumps and restores into separate empty databases, and compares UTF-8 records, relationships, migration history and foreign-key counts. It stops the source RustFS before archiving its volume, restores into a new volume, compares the 8 KiB object byte-for-byte before and after a restart, and verifies unsigned object reads are denied. Images come from `settings.env.example` and are resolved to fixed local image IDs for the run. No application env files or existing containers/volumes are used.

The script exits nonzero on check or cleanup failure. Its private temporary directory retains `report.json`, synthetic database dumps and the S3 archive; generated credentials are removed and only resources created by the run are cleaned up. The printed report includes image IDs, hashes, timing and cleanup results. Review and remove that temporary directory when the evidence is no longer needed.

On 2026-10-02, the rehearsal passed with Bun 1.3.14: Portal 7 migrations, website 25 migrations, expired bookings/expiry notices, booking notification/read/email-state and private notification-email snapshot restoration, S3 restore/restart/private-access checks, and no cleanup errors (21.906 seconds). This is local recovery evidence; actual NAS restore, application-level recovery, runtime signing secrets, future mail-worker outbox data, offsite backups and RPO/RTO remain separate acceptance work.

### Isolated Traefik and application IP check

Use the sibling checkouts and local Docker. Prepare the two existing application images if they are not already cached, then run the check:

```sh
cd /path/to/lab-website/portal
docker build --target api -t hsulab-protal:ci-check .
docker build -t hsulab-web:ci-check ../website
docker pull traefik:v3.7.13
mise exec -- bun deploy/nas/check-proxy.mjs
```

The check uses the current `compose.yaml` Traefik flags and `routes.yaml`, replacing only the allowlisted Tunnel peer IP with a test container's actual IP. It creates two isolated internal networks with no published ports, uses the current Portal `clientInfo` and website Bun server code, and substitutes synthetic HTTP responses for application business logic. Image IDs and current source hashes are recorded in its private temporary `report.json`; failure logs are retained. Only containers and networks created by the run are removed, and cleanup failure makes the run fail.

On 2026-10-02, real Traefik 3.7.13 passed the web/dashboard/API/OIDC/SAML route checks for visitor IPv4/IPv6, HTTPS scheme and nosniff. Forged Tunnel peer headers were rejected with 403; malformed or missing `CF-Connecting-IP` did not adopt a forged XFF address. Direct requests to the application's network ignored visitor-header forgery, the edge network could not reach application origins, unknown hostnames returned 404, and website stop/restart produced 502 then recovery. Cookie and Authorization test markers did not appear in the access log; cleanup had no errors.

This verifies local network/IP handling and routing with probe backends. It does not exercise a live Cloudflare Tunnel, real visitor headers, NAS network/firewall rules, ForwardAuth authorization, OIDC/SAML transactions or full application SSR. The production allowlist uses the actual socket peer, as described in [Traefik IPAllowList](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/ipallowlist/); retain that behavior when rendering NAS settings.

Current installation status must be checked live. On 2026-10-02, NAS administrator access, dedicated persistent volumes, private runtime secrets and the infrastructure containers were installed. Application releases, migrations, account bootstrap and the full release checklist remain separate acceptance work.

### Current NAS Tunnel and hosted deployment (2026-10-03)

The approved entry is **hsulab-nas-tunnel** (`b80a2370-5280-4c46-aafc-7489fabb6c82`), with NAS cloudflared `172.29.47.3` and private Traefik ingress. `deploy.hsulab.net` uses a dedicated Cloudflare Access application and two repository-specific service tokens. Only those tokens match the deployment policy; they are excluded from the existing broad policy. Separate restricted SSH keys and verified host keys are installed. Both repositories have `NAS_DEPLOY_ENABLED=true`. The receiver treats GitHub installation tokens as opaque input, accepting the current JWT alphabet without evaluating or logging them.

Website **v0.1.1**, commit `8fa991133260900c2ac3f0dc6719e9db218c8562`, passed hosted deployment [37077451245](https://github.com/ncku-hsulab/hsulab-web/actions/runs/37077451245): verified database/S3 backups, all 26 migrations and application/booking-expiry health checks. Image: `ghcr.io/ncku-hsulab/hsulab-web@sha256:b086d81e06405036dfbec73c9daf7e3be058edeef0878f6a2fc3311c367cadb1`.

Portal **v0.1.2**, commit `e8ea057e758cc8b673c96924fe6860cf22beb588`, passed CI and immutable image builds. [37081570561](https://github.com/ncku-hsulab/hsulab-protal/actions/runs/37081570561) completed hosted deployment after the NAS Docker probe workaround: 12 migrations, verified backups, API/Dashboard/OIDC HTTP readiness and database checks. API image: `ghcr.io/ncku-hsulab/hsulab-protal@sha256:b4cd1909a1131985b789b15a23cd653a70f1879a6e0f28e41cf9b40ec30ce6d6`; Dashboard image: `ghcr.io/ncku-hsulab/hsulab-protal-dashboard@sha256:b1dda6231ef7dc72574293ebca1196463034d13ce6f23fd029a3c6ac4d62b697`. The failed deploy alone was retried; images were not rebuilt.

The NAS Docker 24.0.2 daemon panicked at `monitor.go:190` after timed-out exec health probes ([Moby #45804](https://github.com/moby/moby/issues/45804)). HsuLab NAS Compose now disables Docker exec probes; deployment gates successful state on bounded host HTTP checks, PostgreSQL checks and the website worker's existing heartbeat. Image health checks remain available on other hosts. Restore NAS Docker probes only after fixing the engine. This workaround does not replace continuous external monitoring. A second panic at 09:09 +08:00 was traced to the pre-existing `fastapi-dls` container's health probe. That unrelated NVIDIA licensing service requires the user's pending authorization to pause; it is not silently reconfigured. Memory/I/O pressure was observed, and OOM flags were false. Preserve the panic logs and configuration backups under the private NAS backups directory.

Both app CNAMEs now target the NAS tunnel. The old hsulab-site apex custom domain was detached while preserving the Worker for rollback. Both public pages, OIDC discovery and private-mail 401 were observed after cutover. Only hsulab.net and protal.hsulab.net were removed from UDM ingress; nas.hsulab.net, assets.hsulab.net, WARP and fallback remain. A later NAS daemon panic interrupted the connector and returned Cloudflare 1033; successful release and an earlier browser screenshot do not prove continued availability. Recovery and stable operation remain open until the unrelated probe issue is resolved.

At 09:25 +08:00 the restored connector reported four healthy HTTP2 connections, but the public website/API timed out. Direct private-IP checks also timed out for the website and API while the dashboard returned 200. Application logs showed listeners started; their processes were in uninterruptible I/O wait, and NAS memory/I/O pressure was high. A connected tunnel and running containers are insufficient readiness evidence. No unrelated Synology service, storage setting or licensing container was changed to mask this host problem.

Four external volumes and independent Portal S3 credentials are installed. Both designated admins are PENDING and must complete email verification; each has independent website:admin access, and hidden website members are linked to their actual Portal issuer/subject. The lab-website OIDC/directory application uses only website roles. The mailbox bucket `hsulab-protal-mail-do-not-delete`, NAS credentials and admin quarantine are installed. Catch-all is enabled for hsulab-inbound-mail, retaining Gmail copies on success and as the NAS-failure fallback. The authenticated NAS ingest boundary returned invalid_envelope 400 without writing a message. Real receipt/attachments and recipient inbox placement remain unverified. No real aliases or owners were invented. The two NAS runners and removed-disk apfs-reader remain stopped.

## Outgoing mail — Cloudflare Free (2026-10-02)

The approved sender is `noreply@hsulab.net`. Cloudflare allows free Worker sends to individually verified destination addresses, including accounts that only have Email Routing. Arbitrary unverified recipients require Workers Paid. Each new member must complete both Cloudflare's destination verification and Portal's independent account email verification. Adding an address does not activate a Portal account. [Official pricing](https://developers.cloudflare.com/email-service/platform/pricing/).

`apps/mail-worker/wrangler.jsonc` owns the `hsulab-mail` Worker in HSU Lab account `9ecfc808088cd452a8f21213a5f5910b`. Its endpoint is `https://hsulab-mail.hsulab000.workers.dev/send`. A live health/authentication/allowlist check has passed; both designated addresses are Verified. A real Free send to nm6154041@gs.ncku.edu.tw returned 202 with a message ID; recipient inbox placement and authentication headers remain unverified. The old hsulab-site Worker remains available for rollback; its apex custom domain is detached only after the NAS website passes health checks. Other existing services are preserved.

NAS only needs outbound HTTPS. No SMTP server, inbound SMTP port, NAS public A record, external VPS or NCKU PTR is needed for this route. The prepared, never-enabled Postfix configuration was removed after the Free decision. Existing Email Routing DNS records were preserved. Validate SPF/DKIM/DMARC alignment from a received message before claiming deliverability; no system can promise that every recipient classifies all mail as inbox mail.

Portal uses `MAIL_WORKER_URL=https://hsulab-mail.hsulab000.workers.dev/send` and its own `MAIL_WORKER_TOKEN`; remove `SMTP_URL` when selecting the Worker. Keep local Mailpit SMTP unchanged for development. The website's notification worker uses its independent token and the same endpoint; implementation of that worker and durable retry/receipt states remains in the release checklist.

The two random tokens are stored as Cloudflare secrets `PORTAL_TOKEN` and `WEBSITE_TOKEN`. The private local operator copy is `secrets/mail-worker.json`, mode 600, ignored by Git and Docker. Copy each token only to its corresponding NAS application env file, restrict and back up those files, and revoke each token independently when needed. Never use the Workers deployment API token as the application mail token. Local `.dev.vars` uses separate dummy tokens and simulated sending; it is excluded from Git and Docker.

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

Portal's release workflow includes a gated `mail` deployment job with the same Bun lockfile cache. GitHub environment `cloudflare-mail` accepts only `v*` tags and now stores `CLOUDFLARE_MAIL_API_TOKEN`; repository variable `MAIL_WORKER_DEPLOY_ENABLED=true`. The user explicitly approved token creation on 2026-10-03. Both Workers were deployed successfully with that token through the locked local Wrangler version. Their `/health` endpoints return 200 and anonymous `/mail/mailboxes` returns 401. The inbound Worker has cron `17 * * * *`. Portal v0.1.2 was queued before the gate was enabled, so its mail job was skipped; automatic deployment is enabled for subsequent releases and is not yet a completed Actions mail-job result.

The approved token `hsulab-protal-mail-actions` grants HSU Lab account-wide Workers Scripts: Edit and expires 2027-10-04. It has no DNS, zone, Access, or token-management permissions. The protected operator copy is ignored by Git and Docker; runtime application tokens remain independent. Prefer a per-Worker Editor token when the account's provisioning interface supports it. Cloudflare's [Workers authorization documentation](https://developers.cloudflare.com/workers/authorization/workers/) and [account-owned token instructions](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) describe those narrower alternatives.

Store the token through an interactive terminal prompt, never in chat, Git, a shell argument or a workflow file:

```sh
gh secret set CLOUDFLARE_MAIL_API_TOKEN --repo ncku-hsulab/hsulab-protal --env cloudflare-mail
gh secret list --repo ncku-hsulab/hsulab-protal --env cloudflare-mail
```

The approved token passed the Cloudflare active-token check and deployed outgoing version `fa53aef0-0975-49f9-b723-731b1a3948ea` and inbound version `454fff53-f6fa-4265-a80a-4b54894fc398`. Existing application secrets are retained by `secrets.required`; they are not stored in GitHub. Record the first completed Actions mail job separately from NAS deployment and actual email delivery. NAS deployment remains independently gated by `NAS_DEPLOY_ENABLED`.

## DSM and Time Machine

The public DSM URL https://nas.hsulab.net/#/signin rendered its sign-in form in the browser. This confirms availability at the observed time, not the cause of an earlier white screen. Its existing UDM route is preserved.

Time Machine was stopped with the user's approval. A later restart did not begin: `tmutil destinationinfo` reports no configured destinations and AutoBackup is off. This deployment did not remove a destination. Restoring the original NAS destination requires the user's pending choice. Do not claim backup has resumed or silently recreate its configuration.
