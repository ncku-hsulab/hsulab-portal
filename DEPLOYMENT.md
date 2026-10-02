# NAS release deployment

Targets: private repositories `ncku-hsulab/hsulab-web` and `ncku-hsulab/hsulab-protal`, Synology NAS `10.70.0.46`, domains `hsulab.net` and `protal.hsulab.net`. The `protal` spelling is intentional.

Both repositories use Bun 1.3.14 and frozen `bun.lock` installs. The website builds and serves SSR with Bun. Portal's existing OIDC/SAML service stays on Node 24.20.0: oidc-provider reports Bun as an unsupported runtime. Website tests using Node module hooks also retain Node. These compatibility paths are explicit, not a claim of an all-Bun runtime.

## Release

From either repository, choose a new unused version. `v0.1.0` already exists; the examples use `v0.1.1`:

```sh
./release.sh v0.1.1 --dry-run
./release.sh v0.1.1
```

The script requires a clean, committed checkout already pushed to `origin/main`, fetches existing tags, then checks that the latest `main` push CI run for that exact commit completed successfully. Missing, pending, failed or unavailable CI blocks publication. It reuses that GitHub result instead of reinstalling dependencies or rerunning local checks/builds; `--dry-run` performs the same read-only gates without creating a tag or release. The annotated tag is pinned to the verified commit. Actions still verifies and builds the actual release. If release publication fails after tag push, retry `gh release create v0.1.1 --verify-tag --generate-notes`; do not create or move the tag again. Versions must be new `vMAJOR.MINOR.PATCH` tags. Publishing a release through GitHub also triggers this pipeline.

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
4. Copy `deploy/nas/` to a private NAS setup directory and run `sudo bash setup.sh`. This installs infrastructure and the trusted deployment script. It refuses a pre-existing persistent volume pointing to a different path. RustFS storage is assigned to its container UID 10001. Application/data ports stay private; the approved UDM mode publishes only Traefik on `10.70.0.46:18080` and allows the UDM socket peer `10.70.0.1/32`.
5. Reuse the existing remotely managed **UDM** Tunnel (`lab-udm-tunnel`, `444796da-1582-4bc4-b74b-205c8c99160c`). Set `TUNNEL_MODE=udm`, `UDM_IP=10.70.0.1`, `NAS_LAN_IP=10.70.0.46`, `TRAEFIK_LAN_PORT=18080` in settings. `setup.sh` installs the `udm.yaml` overlay, renders the socket-peer allowlist and keeps the separate NAS cloudflared stopped. Route **both** public hostnames to `http://10.70.0.46:18080`; their proxied CNAME target is `444796da-1582-4bc4-b74b-205c8c99160c.cfargotunnel.com`. Keep existing UDM routes and its final 404 fallback. Keep visitor-IP headers enabled and Pseudo IPv4 from overwriting visitor addresses; applications trust only the private Traefik socket peer before using `CF-Connecting-IP`. Before cutover, verify that a WARP client cannot reach the private origin port with forged CF headers: private traffic can share the UDM source IP. If it can, block direct private-client access to that exact origin/port with a scoped Gateway rule before trusting the peer. A CIDR allowlist alone does not distinguish these two UDM traffic paths. Never point public DNS at the NCKU public IP or publish S3/database ports. Before replacing the apex Worker custom domain, verify the NAS website/API/issuer from UDM and preserve the original Worker domain for rollback. For a deliberately separate NAS connector, `TUNNEL_MODE=nas` retains the original token-file/private-edge mode.
6. Install each repository's reviewed `deploy/compose.yaml` as the corresponding root-owned `config/hsulab-web.yaml` or `config/hsulab-protal.yaml`. Install `receive-release.sh` with mode 700. Generate a separate deployment SSH key for each private repo; append only the public key to Henry's existing authorized_keys, preserving his normal operator key. Prefix each deployment key with `from="10.70.0.1",restrict,command="sudo -n /usr/bin/env PATH=/usr/local/bin:/usr/bin:/bin /volume1/hsulab-services/bin/receive-release.sh hsulab-web"` (use `hsulab-protal` for the other key). This requires the already-authorized noninteractive sudo setup. These keys cannot open a shell, upload arbitrary Compose, forward ports or deploy the other project. App images still receive their own runtime secrets, so trust release writers and protect the `nas` GitHub environment.
7. In each repo's `nas` environment, set `NAS_SSH_KEY`, `NAS_SSH_KNOWN_HOSTS` (verified NAS host key under alias `hsulab-deploy`), and `NAS_SSH_CONFIG` (OpenSSH configuration with Host `hsulab-deploy`, Henry's username and the authenticated private transport). The workflows enforce batch mode, the supplied identity and strict host-key checking. NCKU's IP does not accept inbound connections; direct Internet SSH to 10.70.0.46 cannot work. The scoped Access SSH hostname through UDM and WARP enrollment are alternatives pending the user's selection; no new public SSH route or Access credentials have been activated. If Access is selected, the config must use an official pinned cloudflared client (for example a Docker ProxyCommand) and this repo's separate `NAS_ACCESS_CLIENT_ID` / `NAS_ACCESS_CLIENT_SECRET`. Do not grant CI unrestricted private-network access. The existing WARP enrollment policy accepts any service token; explicitly exclude deployment-only tokens there before issuing them.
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

### UDM Tunnel entry point (2026-10-03)

The user explicitly requested the existing UDM connector. Live inspection found `lab-udm-tunnel` healthy with four connections and its UDM cloudflared service active. Configuration version **5** now adds `hsulab.net` and `protal.hsulab.net` → `http://10.70.0.46:18080`, preserving the existing `nas.hsulab.net`, `assets.hsulab.net`, private-network setting and final 404. The Portal proxied CNAME was created (`267dc6fcd57aec4a8929e6a27d0ff359`). This is actual Cloudflare configuration, not proof of a working application.

At inspection the NAS HsuLab containers were stopped, no application releases existed, and ports 18080/8080 refused UDM connections. NAS ping and DSM HTTPS returned normally, but SSH was intermittent. Portal HTTPS currently returns 502; apex HTTPS still returns 200 from the existing `hsulab-site` Worker. The apex domain has **not** been detached or moved to Tunnel DNS while the replacement origin is unavailable. The UDM overlay and socket-peer allowlist must be installed, applications deployed/migrated, and actual origin/client-IP behavior checked before apex cutover. Current CLI `wrangler whoami` reported unauthenticated; the Cloudflare connector credential successfully read and updated Tunnel/DNS, so this work does not require exporting another CLI's OAuth credentials.

### Previous staged NAS Tunnel (2026-10-02; superseded by UDM)

The remotely managed `hsulab-nas` Tunnel is `72ade42e-3a08-4f14-b512-5ab546d42305` in the HSU Lab account. Configuration version 1 routes `hsulab.net` and `protal.hsulab.net` to `http://traefik:8080`, followed by a `http_status:404` catch-all. Its token is saved privately in local `secrets/tunnel-token`, NAS private staging and `/volume1/hsulab-services/secrets/tunnel-token`, all mode 600. Private staging remains separate from the installed storage root.

Fresh NAS settings and private database/S3/application credentials are retained in local and NAS private staging and now installed under `/volume1/hsulab-services`; directories are 700 and the four env files are 600. OIDC uses a new P-256 signing key, independent storage/cookie keys and a matching confidential website client; MFA, OTP, gateway and website session keys are independent of development. Dotenv roundtrips, Portal/OIDC configuration, signing and MFA encryption were checked. No existing keys were regenerated. Preserve these files for this deployment; do not rerun fresh key generation on release. Administrator inventory confirmed `172.29.46.0/24` and `172.29.47.0/29` do not overlap existing routes/networks. GitHub/Discord OAuth and real SAML SP configuration remain pending; no dummy external providers were enabled.

NAS TCP connections to both `region1.v2.argotunnel.com:7844` and `region2.v2.argotunnel.com:7844` succeeded. The installed cloudflared container connected successfully; Cloudflare reports healthy with four connections. Tunnel requires outbound port 7844, whereas the mail Worker uses outbound HTTPS. Neither route requires inbound access to NCKU's public IP. [Connectivity pre-checks](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/troubleshoot-tunnels/connectivity-prechecks/).

That earlier check verified only NAS connector connectivity; application routing and real visitor-IP handling still require end-to-end checks. DNS was unchanged during that installation. The later UDM configuration above supersedes its ingress path. `auth.hsulab.net` remains the Kubernetes Dex service. Preserve the existing apex Worker until replacement origin health and rollback are ready; the full release checklist remains authoritative.

The first installation overlapped a large runner-image import with infrastructure startup. NAS I/O load rose, SSH and PostgreSQL probes timed out, and the container runtime restarted; the precise restart cause is unconfirmed. The image import was interrupted and the new HsuLab containers were stopped cleanly before retrying. The existing Ubuntu container was restored; the user confirmed the APFS USB disk is removed and its container should stay stopped. No volumes or persistent directories were deleted. Sequential setup then passed, including S3 bucket initialization and client-network connectivity. `setup.sh` now starts services one at a time, and S3 initialization bounds individual AWS connection/read timeouts. Complete image imports before starting further workloads on this 4 GiB NAS; do not infer sustained-load acceptance from this recovery.

The reduced runner image was loaded with the archive SHA-256 verified on the NAS; its Linux/amd64 image config is `sha256:2d25c7b446809b826f11254d03a8466c6ee3cabbb0956d36f33e44a8a828c59e`. GitHub now reports repository-scoped `hsulab-web-nas-46` and `hsulab-protal-nas-46` online with the `hsulab-nas-deploy` label. Registration tokens were transferred directly into root-owned 600 files, and runner state is persistent under the dedicated root. Both NAS deployment gates remain false while application and full release acceptance are incomplete.

After registration, the short-lived token files were emptied while preserving their 600 permissions and bind paths. Both runners restarted and returned online from persistent credentials, with one registered runner in each repository. The private bucket passed an authenticated head check after RustFS restart, and both PostgreSQL services returned `SELECT 1`. An idle/startup memory snapshot showed roughly 35–47 MiB per runner and 138 MiB for RustFS; this is not an application-load benchmark. Initializer/migration containers close stdin explicitly so a host-operator heredoc cannot be consumed by `docker compose run`.

## Outgoing mail — Cloudflare Free (2026-10-02)

The approved sender is `noreply@hsulab.net`. Cloudflare allows free Worker sends to individually verified destination addresses, including accounts that only have Email Routing. Arbitrary unverified recipients require Workers Paid. Each new member must complete both Cloudflare's destination verification and Portal's independent account email verification. Adding an address does not activate a Portal account. [Official pricing](https://developers.cloudflare.com/email-service/platform/pricing/).

`apps/mail-worker/wrangler.jsonc` owns the `hsulab-mail` Worker in HSU Lab account `9ecfc808088cd452a8f21213a5f5910b`. Its endpoint is `https://hsulab-mail.hsulab000.workers.dev/send`. A live health/authentication/allowlist check has passed; both designated addresses are Verified. A real Free send to nm6154041@gs.ncku.edu.tw returned 202 with a message ID; recipient inbox placement and authentication headers remain unverified. The current hsulab.net website Worker and other existing services are preserved.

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

Portal's release workflow includes a gated `mail` deployment job with the same Bun lockfile cache. GitHub environment `cloudflare-mail` now exists and accepts only `v*` tags; its secret is still absent and repository variable `MAIL_WORKER_DEPLOY_ENABLED` is explicitly `false`. The current Cloudflare connector cannot manage account API tokens: its token inventory request returned authorization error 9109. No token was created through that connection.

Create an account-owned token in HSU Lab, named `hsulab-mail-github-release`, with **Editor only for the existing `hsulab-mail` Worker**. This deploy does not change zone routes or custom domains, so it does not need DNS, zone, account-token-management, or product-wide Workers permissions. Cloudflare's current [Workers authorization documentation](https://developers.cloudflare.com/workers/authorization/workers/) supports per-Worker Editor tokens for existing Worker deployment; [account-owned token instructions](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) describe provisioning. If the account UI cannot select that Worker scope, leave the gate off rather than broadening access.

Store the token through an interactive terminal prompt, never in chat, Git, a shell argument or a workflow file:

```sh
gh secret set CLOUDFLARE_MAIL_API_TOKEN --repo ncku-hsulab/hsulab-protal --env cloudflare-mail
gh secret list --repo ncku-hsulab/hsulab-protal --env cloudflare-mail
```

Before enabling `MAIL_WORKER_DEPLOY_ENABLED=true`, verify deployment of the approved Worker code under this scoped token, check health/authentication/recipient rejection again, and ensure both application secrets remain present. Then the first accepted release can exercise the mail job; record that run separately from the NAS deployment and actual email delivery. Worker application secrets are retained on code deploys; they are not stored in GitHub. NAS deployment remains separately gated by `NAS_DEPLOY_ENABLED`.

### Latest NAS state (2026-10-02 21:28 +08:00)

Read-only inventory found both runners, both PostgreSQL containers, RustFS, Traefik and cloudflared stopped around 21:16. The PostgreSQL/runners exit code was 137, but Docker reports OOMKilled=false; this does not establish the cause. All three installed persistent volumes remain. NAS load was 9.83, with a substantial I/O component. The icon change prepares a fourth external volume and independent Portal RustFS credentials; these have not been installed. Do not treat the earlier healthy/online snapshot as current. Investigate the stop and storage load before adding or restarting workloads; the application release and DNS cutover remain disabled.

## 2026-10-03 DSM and hosted-runner migration status

The public DSM URL `https://nas.hsulab.net/#/` returned HTTP 200 and rendered its sign-in form in the browser. The login JavaScript, SessionData, Defs and UIString endpoints returned HTTP 200; their measured response times were 0.15–2.30 seconds. A reload initially remained blank while DSM initialized. No browser console errors were observed. This confirms current page availability, not the cause of every previous white screen.

NAS load peaked at 44.25 with processes blocked in page/Btrfs waits, and both PostgreSQL containers and the unrelated existing fastapi-dls health probes failed. RAID md2 still showed both members present ([UU]); old SATA wake-up/reset messages recovered and do not establish a disk failure. Time Machine was stopped with the user's approval, but NAS stalls persisted afterward. Stop the two NAS runners and the newly started HsuLab data/initializer workloads to reduce pressure; their persistent volumes and secrets are preserved. Do not diagnose a disk failure or blame the runners alone from this snapshot.

Both release deploy jobs now use GitHub-hosted ubuntu-latest. The NAS SSH receiver and both fixed app Compose files are installed, and their read-only receiver checks passed. The local receiver check covers malformed version/image/actor/token rejection and Docker credential cleanup; workflow YAML and shell syntax were checked. The authenticated hosted-to-NAS transport, deployment keys, actual release and NAS application health remain pending; NAS_DEPLOY_ENABLED remains false. No apex DNS cutover or new release was performed.

After stopping the new workloads, fastapi-dls returned healthy; only it and Traefik remain running. Load was still 13.75, so sustained NAS recovery is not confirmed. The attempted Time Machine restart did not begin: destinationinfo now reports no configured destinations, and the system preference has AutoBackup=0 and an empty Destinations array. This run did not remove a destination or disable automatic backup; ask the user before recreating the previously configured NAS destination.
