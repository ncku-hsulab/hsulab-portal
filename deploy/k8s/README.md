# Kubernetes production infrastructure


> The export workspace is a 4 GiB per-Job emptyDir. Pod anti-affinity serializes scheduled and manual exports on the single node. Check Job completion and NAS acknowledgements. Historical backup-export PVC and host-state paths below are retired.
> 2026-12-27 — Current production storage is owned by hsulab-infra under clusters/lab/infrastructure/storage. Use operations/storage/restore-postgres.sh for an isolated restore. The original StatefulSet bootstrap and migration commands below are historical only. Daily encrypted exports and release checkpoints still run. Barman WAL archiving and daily physical backups replace the hourly dump. SeaweedFS stores all three private buckets and mirrors to a retained NAS volume.
Production applications and primary data run on PVE `10.70.1.10`, VM 111, with K3s at `10.70.50.1`. NAS `10.70.0.46` stores encrypted backups. Flux pulls release metadata from GHCR; Actions has no SSH connection to NAS or Kubernetes. Portal pins Bun 1.4.4 for dependency management; Portal identity services use Node.js 24.20.0.

## Topology

```mermaid
flowchart LR
  Visitor --> Cloudflare
  Cloudflare --> Tunnel["hsulab-nas-tunnel: two K8s connectors"]
  Tunnel --> WebProxy["Website Traefik sidecar"]
  Tunnel --> PortalProxy["Portal Traefik sidecar"]
  WebProxy --> Web["Website Bun SSR"]
  PortalProxy --> Portal["Portal Node API / dashboard"]
  Web --> WebData["Website PostgreSQL 17 / private RustFS"]
  Portal --> PortalData["Portal PostgreSQL 17 / private RustFS"]
  WebData --> Backup["Encrypted exports"]
  PortalData --> Backup
  Backup --> NAS["NAS backup storage"]
  Actions["GitHub hosted Actions"] --> Registry["GHCR images / release metadata"]
  Registry --> Flux["Existing K3s Flux controllers"]
  Flux --> Receiver["Local release receiver"]
  Receiver --> BackupJob["Kubernetes backup Job"]
  BackupJob --> NAS
```

The application origins are private ClusterIP services. The existing Tunnel name is retained even though its connectors run in Kubernetes. Other infrastructure routes are outside this application's deployment boundary.

## Persistence and isolation

- Namespace: `hsulab-production`.
- Dedicated 256 GB VM disk: `vm-111-disk-3`, serial `HSULABDATA20261004`.
- Filesystem: ext4, label `HSULAB_DATA_KEEP`, UUID `e049ea82-2b70-4392-b092-40de11c89ff9`, mounted at `/srv/hsulab-data`.
- UUID-based mounting intentionally fails when the data disk is missing; it must not silently write onto the operating-system disk.
- Five local PV/PVC pairs use explicit `do-not-delete` names, node affinity and `Retain`: independent website/Portal PostgreSQL, independent website/Portal S3, and backup export staging.
- Databases, S3 and application ports are private. There are no public NodePorts, host ports or S3 consoles. Workloads do not mount service-account tokens.
- Default-deny network policies allow only the application's cloudflared pods to reach proxy port 8080. Direct application ports remain blocked.
- Traefik accepts forwarded information only on the isolated connector path. Applications trust only their loopback sidecar before restoring a validated `CF-Connecting-IP`.
- Legacy NAS application writers and connector remain stopped. Retained NAS data and migration snapshots are recovery sources, not continuously updated primary replicas.

Do not delete PVs/PVCs, prune persistent volumes or restart legacy writers during normal operation.

## Browser policy and access logs

The rendered website/Portal sidecars apply the browser policy to HTML as well as APIs: frame denial, enforced `base-uri`/`object-src`/`frame-ancestors`, no-referrer, one-day host-only HSTS and restricted camera/microphone/geolocation. The complete script/resource CSP is report-only while SSR nonces and resource compatibility are validated; it does not yet enforce script restrictions.

Sign-in bot protection loads Cloudflare Turnstile from `challenges.cloudflare.com`, so the report-only CSP allows it in `script-src` and `frame-src`. The keys are optional entries in the `portal-runtime` Secret, which the API reads through `envFrom` at startup:

| Key                    | Notes                                                                                  |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `TURNSTILE_SITE_KEY`   | Public widget key (widget "HsuLab sign-in", managed mode, `hsulab.net` and subdomains) |
| `TURNSTILE_SECRET_KEY` | siteverify secret; never in Git, logs or local files                                   |

With either key unset the check is off. siteverify uses the API's existing public :443 egress. Local development and tests use Cloudflare's published test keys, never the real secret.

All three Traefik proxies discard URL fields and request/response headers before access logs are written. Only timestamp, router/service names, method, response status, duration and retry count are retained, alongside Traefik's fixed logger metadata. Calendar tokens, cookies and Authorization values must never be retained.

Run `mise exec -- node deploy/k8s/check-ingress.mjs` to check rendered policies without contacting the cluster. Updating source does not update production: review the specific ConfigMaps and proxy arguments, apply only the intended changes and restart the affected proxies. Do not apply the complete initial manifest to a running environment. Assess retained historical logs privately and rotate affected subscriptions after the logging correction is deployed.

## Deployment tooling

`render.mjs` produces non-secret initial resources and requires three immutable image digests:

```sh
# Set WEB_IMAGE, PORTAL_IMAGE and DASHBOARD_IMAGE to approved @sha256: references.
mise exec -- node deploy/k8s/render.mjs
kubectl apply --dry-run=server -f deploy/k8s/generated/workloads.json
```

The generated initial manifest deliberately starts connectors at zero replicas until restoration and ingress verification complete. **Do not apply the complete initial manifest to an existing production deployment:** it can stop ingress and overwrite newer release images. Use the [release procedure](../../docs/CI-CD.md).

### Two replicas and online releases

`web` and `portal` run two replicas with `RollingUpdate` (`maxUnavailable: 0`, `maxSurge: 1`), a `PodDisruptionBudget` of one, and `ClientIP` session affinity on their Services so per-process caches and in-flight refresh-token rotations stay on one pod. Everything still runs on the single control-plane node (the second worker stays off by decision), so this covers releases and pod failures, not a node failure.

Before any change the receiver runs `migration-plan.mjs` (installed next to it in `/opt/hsulab/bin`) inside the new image. If every pending migration only adds (new tables, nullable or defaulted columns, indexes), the release is online: backup while the old release serves, migrate, then roll pods one at a time. Anything that drops, renames, tightens or deletes uses the stopped-writer flow (maintenance route, replicas 0, backup, migrate, start). Write schema changes expand-then-contract across two releases to stay online; a reviewed migration can carry `-- hsulab:online-safe` or `-- hsulab:requires-downtime` to override the heuristics.

An online migration that rewrites a table under an exclusive lock sets `SET LOCAL lock_timeout = '5s'`. If the old release keeps that lock busy, the migration fails and rolls back whole, and the old release keeps serving. Prisma still records the attempt as failed, so before a retry run `prisma migrate resolve --rolled-back <migration>` in the image, then deliver a new release ID (the failed Job's ID stays under review).

### Gateway agent preflight

The apps-gateway agent runs from the Portal API image but is pinned separately in infra (`clusters/lab/infrastructure/public-ingress/apps-gateway/gateway-resources.yaml`). An agent older than what Portal sends answers 503 on every 單一登入 route once its copy expires (2026-12-04, about 40 minutes). So the same plan Job also prints one `GATEWAY` line for Portal images:

- The image carries `apps/api/gateway-agent-minimum.json` (`{"agentVersion": "vX.Y.Z"}`), the oldest agent release that reads what this release sends. Raise it only when Portal starts sending something older agents cannot read.
- Agents report their release (`agentVersion` in `GatewayAgentReport`, from v0.1.85). An agent that does not say counts as v0.1.84 when it acked an access generation and reports no `access_state_*` error, and as unknown (behind any minimum) otherwise. Releases compare numerically.
- If an agent seen in the last two minutes runs an older release, the receiver prints `Gateway preflight: hold …` and exits 75 **before maintenance, backup, migration or any image change**. `poll-release.sh` marks the ConfigMap `delivery.hsulab.net/held=<id>` and retries the same release every minute. The plan Job records the hold in `GatewayReleaseHold` (`requiredAgentVersion`), and Portal notifies administrators once per release (`system.gateway_release_held`). The 應用路由 page shows 「閘道版本過舊」 for an online outdated agent.
- To release: bump the agent image in infra to the held release's API image (a new agent reads what the old and new Portal send), wait until the agent reports, and the next poll goes through. Releases that keep the minimum never hold.
- A plan Job that does not finish holds the release too (`GATEWAY hold preflight unavailable`); check the Job's log in `/opt/hsulab/state/plan-portal-*.log`.

### Rolling Portal back past `202612250200_connect_revocations_per_member`

**Only while Portal has not signed a chain link** (see [The point of no return](#the-point-of-no-return)). After that, fix forward.

Portal v0.1.137 and older store a device-key revocation with `ON CONFLICT ("keyId")`. The migration removed the constraint this needs, so after a rollback every revocation from Connect fails with 500, and Portal gets no new chain roots either. Before the old image starts, give it the index:

```sh
sudo -n kubectl -n hsulab-production exec -i portal-postgres-0 -- psql -X -v ON_ERROR_STOP=1 -U hsulab_portal -d hsulab_portal <<'SQL'
SELECT "keyId", count(*) FROM "ConnectKeyRevocation" GROUP BY "keyId" HAVING count(*) > 1;
CREATE UNIQUE INDEX "ConnectKeyRevocation_keyId_rollback" ON "ConnectKeyRevocation" ("keyId");
SQL
```

If the first query lists a key, two members revoked the same key and the index cannot be created. Do not delete a row: that key could sign again. Fix forward with a new Portal release instead.

Before Portal goes forward again, drop the index, or one member's revocation blocks the other's:

```sh
sudo -n kubectl -n hsulab-production exec -i portal-postgres-0 -- psql -X -v ON_ERROR_STOP=1 -U hsulab_portal -d hsulab_portal \
  -c 'DROP INDEX IF EXISTS "ConnectKeyRevocation_keyId_rollback"'
```

**Installing on the node** (agent, through `ssh hsulab-k3s`; the release that carries these scripts needs them in place before it is published; since 2026-12-09 the receiver also needs `/opt/hsulab/bin/cosign`, see "Security hardening"):

```sh
for f in receive-release.sh poll-release.sh migration-plan.mjs; do
  scp deploy/k8s/$f hsulab-k3s:/tmp/$f
done
ssh hsulab-k3s 'set -e
  for f in receive-release.sh poll-release.sh migration-plan.mjs; do
    sudo install -o root -g root -m 0700 /tmp/$f /opt/hsulab/bin/$f && rm /tmp/$f
  done
  sudo -n bash -n /opt/hsulab/bin/receive-release.sh
  sudo -n bash -n /opt/hsulab/bin/poll-release.sh
  printf "check\n" | sudo -n /opt/hsulab/bin/receive-release.sh hsulab-portal'
```

Install only while no release is in progress (`systemctl status hsulab-release.service` idle; the scripts take `/opt/hsulab/deploy.lock`).

`prepare-disk.sh` accepts only the specified blank disk serial and rejects existing signatures. `restore-migration.sh` accepts only empty target schemas, validates checksums, restores both databases and compares public-table counts. Do not rerun restoration against active production data.

Traefik reads stored `.yaml` configuration at startup with file watching disabled; restart the affected deployment after a reviewed ConfigMap change. Website's startup probe warms `/zh` before readiness.

`flux.mjs` renders only project release sources, scoped service accounts/RBAC and Kustomizations. Each account can patch its pre-created release ConfigMap, and cannot apply application workloads, Secrets, RBAC or storage. Pruning is disabled. Flux does not fight the receiver's stopped-writer maintenance state. The existing read-only registry Secret is used only inside the cluster. `hsulab-release.timer` checks requests locally each minute; the receiver never executes code or manifests supplied by an artifact. An interrupted/failed attempt requires operator review, while an already completed release is a no-op.

## Security hardening (infra audit 2026-12-09)

**Signed releases.** Each release workflow (Portal, website, Connect) signs its image digests with Sigstore keyless signing (`cosign sign`, GitHub Actions OIDC), and signs the release metadata artifact before tagging it `stable`. Two checks use the signatures:

- Flux: every `hsulab-*-release` OCIRepository has `spec.verify` (`flux.mjs`): issuer `token.actions.githubusercontent.com`, subject `https://github.com/ncku-hsulab/<repo>/.github/workflows/release.yml@refs/tags/vX.Y.Z` (or `@refs/heads/main` for a recovery dispatch).
- Receiver: before anything else, `receive-release.sh` runs `/opt/hsulab/bin/cosign verify` on every image of the release, requiring this repository's `release.yml` **at this exact version tag**. The registry login comes from `ghcr-pull-secret` into a 0700 directory that is removed right after; the Sigstore trust root is cached in `/opt/hsulab/sigstore`. Three tries per image, then the release fails with nothing changed (`Signature check failed`).

Install cosign on the node once (root, 0700), from the release the workflows use:

```sh
curl -fsSLo /tmp/cosign https://github.com/sigstore/cosign/releases/download/v3.1.6/cosign-linux-amd64
echo '318a99ade4156a0c4113aa983b46c0a0830fa7896a096c63121ee47b610a94c6  /tmp/cosign' | sha256sum -c -
sudo install -o root -g root -m 0700 /tmp/cosign /opt/hsulab/bin/cosign && rm /tmp/cosign
```

Releases published before the signing change have no signature and are refused by both checks.

**Pods.** `web`, `web-worker` and `portal` run under Pod Security `restricted`: pod `runAsNonRoot` and seccomp `RuntimeDefault`; every container has a fixed uid (node/bun 1000, nginx-unprivileged 101, Traefik 65532), a read-only root filesystem with its own `/tmp` emptyDir, no capabilities and resource limits. The dashboard image is `nginx-unprivileged` and still listens on 80 (containerd 2 lets pods bind low ports). Release Jobs (warm, plan, migrate) run non-root with seccomp too. The namespace keeps `enforce=baseline` and adds `warn`/`audit=restricted`.

**Inventory keys.** The GitHub App key and the Cloudflare inventory token live in Secret `portal-inventory` (all `SYNC_*` keys), read only by the `inventory` container. The `api` container reads the non-secret identifiers from it (it shows them on 系統 › 同步) and never the private key or token; `portal-runtime` (envFrom on the API) no longer holds any `SYNC_*` key.

**Database roles.** Each database has a schema owner (`hsulab_<project>_owner`) and a runtime role (`hsulab_<project>_app`, DML only: no DDL, no TRUNCATE, cannot disable triggers). The migration Job uses Secret `<project>-db-owner` (`DATABASE_URL`, `PASSWORD`); serving pods and the plan Job keep `<project>-runtime`. `db-roles.sql` makes the split (idempotent); `db-roles.sh portal|web|connect` runs it in the Postgres pod and sets the owner's password from the Secret. CONNECT is revoked from PUBLIC and from every other role: only the two roles, `hsulab_monitor` and superusers open the database. A schema owned by any other role stops the run before anything changes. `check-db-roles.mjs` tests it against real PostgreSQL, with both namings and a neighbouring service's database (run by `check-receive.mjs` in `bun run ci`).

**Umami** has its own database `hsulab_umami` on `web-postgres`, owned by the `umami` role (schema `umami`; Umami runs its own Prisma migrations, so there is no owner/runtime split). `umami` has no privileges on `hsulab_web`, and `db-roles.sh` never touches `hsulab_umami`: `db-roles.sql` refuses any database outside its list. Moved out of `hsulab_web` on 2026-12-10; the manifests and Secret are in `hsulab-infra` (`clusters/lab/apps/umami`).

Connect's database `connect` (on `portal-postgres`) has the owner `connect_owner`; its runtime role keeps the name `connect`, so `CONNECT_DATABASE_URL` in `connect-runtime` does not change. `connect-release.sh` runs the migration Job with `connect-db-owner` (`DATABASE_URL` → `CONNECT_DATABASE_URL`) and stops before stopping any writer when that Secret is missing; `check-connect.mjs` checks both. The daily dump keeps using `connect` (it can read every table). A rerun of `connect-db-bootstrap.sh` leaves the database with `connect_owner`.

One-off for Connect (agent: ssh, while no release runs; nothing is printed):

1. Create `connect-db-owner`: generate a 32+ character password locally; keys `PASSWORD` and `DATABASE_URL` = `postgres://connect_owner:PW@portal-postgres:5432/connect?sslmode=disable` (the same host and options as `CONNECT_DATABASE_URL`). Apply it with `kubectl apply -f -` from stdin.
2. Install the new `connect-release.sh` in `/opt/hsulab/bin` (as for `receive-release.sh` above). Until then the next Connect release still migrates as `connect`, which fails after step 3.
3. `bash deploy/k8s/db-roles.sh connect` on the host. It prints the owner of every table (`connect_owner`) and `app_can_create = f`.
4. Check the service: `connect-api` keeps serving (`/api/v1/machines` answers 401 without a token), and the next Connect release's migration Job log shows goose running as the owner.

**Edge limits.** The Portal sidecar limits POSTs to sign-in (`/api/v1/auth/`, `/api/v1/gateway/sign-in/`, `/api/v1/email-change/`, OIDC `/interaction/`: 60/min, burst 120) and sends (`/api/v1/announcements`, push test: 20/min, burst 40) per visitor address (the rightmost `X-Forwarded-For` entry outside Cloudflare's ranges; one IPv6 /64). Token, device and JWKS endpoints and everything the CLI calls are not limited here. The website's CSP is its own (nonce); the sidecar no longer sets one for `hsulab.net`.

## Operational commands

Run these commands on the Kubernetes host through the approved authenticated management path. Do not change a global kube context or print runtime Secret contents.

```sh
sudo -n kubectl -n hsulab-production get pods,pvc
sudo -n kubectl -n hsulab-production get jobs
df -h /srv/hsulab-data

sudo -n kubectl -n hsulab-production rollout restart deployment/web
sudo -n kubectl -n hsulab-production rollout status deployment/web --timeout=120s

sudo -n kubectl -n hsulab-production rollout restart deployment/portal
sudo -n kubectl -n hsulab-production rollout status deployment/portal --timeout=120s

sudo -n kubectl -n hsulab-production get cronjobs,jobs
sudo -n kubectl -n hsulab-production get ocirepositories,kustomizations
sudo -n cat /srv/hsulab-data/backup-export/state/last-hourly-backup /srv/hsulab-data/backup-export/state/last-daily-backup
sudo -n journalctl -u hsulab-release.service --since today --no-pager
```

A restart does not apply migrations or select a new image. Releases preload their immutable application and dashboard images before maintenance, with a bounded thirty-minute preparation deadline, then perform their own stop-write backup, migration and readiness sequence. Registry delays cannot take the current release offline during preparation. The longer preparation deadline handles the observed slow registry transfer; migration retains its separate five-minute deadline and executes only once.

Tunnel route changes make at most three attempts for transient connection, rate-limit or server failures. Each attempt reads the current configuration before changing only the selected application's service; an already-applied route requires no write. This handles an accepted Cloudflare update whose response times out without replaying stale configuration. Authentication errors, ambiguous hostnames and invalid provider responses stop deployment. The deployment lock serializes application releases; avoid concurrent manual Tunnel edits during a release.

Published release recovery runs from main and reuses its existing immutable images; see [CI/CD](../../docs/CI-CD.md). Actions publication success does not prove runtime deployment. The project Kustomization waits for the receiver's exact release acknowledgement.

## Backup policy

| Backup  | Schedule                                        | Contents                                                                   | Target RPO                        |
| ------- | ----------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------- |
| Hourly  | CronJob at minute 17 of each UTC hour           | PostgreSQL logical dumps: `hsulab_web`, `hsulab_umami`, `hsulab_portal`, `connect` | One hour                          |
| Daily   | CronJob at 19:10 UTC                            | Databases, three private S3 buckets, runtime secrets, workloads and images | One day for objects/configuration |
| Release | Before migration, with affected writers stopped | The daily contents (`run-backup-job.sh daily`)                             | Release checkpoint                |

Completed backups are stored under `/volume1/hsulab-backups/hsulab-production-DO-NOT-DELETE/{hourly,daily}`, restricted to root and retained for at least 30 days. Cleanup is confined to completed old archives in these directories.

Exports are encrypted with AES-256-GCM CMS using an RSA recovery public key. The forced NAS receiver validates bounded transfer length and SHA-256 before acknowledgement. The operator recovery private key is stored on NAS in `/volume1/hsulab-backups/hsulab-production-recovery-keys-DO-NOT-DELETE/backup-decrypt.key`, with root ownership, directory mode 700 and file mode 600. This directory is outside archive retention cleanup and is not included in application backups. Maintain an independent offline copy; key material must never enter Git. See [recovery key handover](RECOVERY-KEYS.md).

Daily Jobs read only nine named Secrets (web, Portal and Connect runtime, the Connect bridge and internal CA Secrets, registry, and `backup-target`) and namespace recovery resources using a dedicated read-only service account. They include live configuration in encrypted archives. The backup target Secret is mounted only in backup Jobs; the decrypting private key stays outside Kubernetes and outside retention cleanup. Jobs share the existing dedicated backup-export PVC and a filesystem lock, use non-root containers, and have no hostPath, application-storage mount or Kubernetes write permission. Their network policy permits database/S3 reads, the Kubernetes API and the private backup receiver only.

`backup.mjs` renders initially suspended CronJobs. Run one hourly and one daily Job and require receiver acknowledgement before unsuspending them and disabling the old systemd backup timers. Preserve all existing NAS receiver, retention and recovery-key paths. The release receiver invokes `run-backup-job.sh daily` and waits for success before migrating.

The production cutover completed on 2026-10-08: both CronJobs are active, the old backup timers are disabled, and the local release timer is enabled. Native hourly backup `20261008T043026Z` and complete backup `20261008T042104Z` were acknowledged by the NAS receiver. The current backup image is `ghcr.io/ncku-hsulab/hsulab-backup@sha256:ae640cb1e656b6dacb10d59317c0a854def7210a7ef1be4614cc9cbe1f236f3d`. Both project Flux sources and Kustomizations are ready; runtime acknowledgements survive repeated reconciliation.

```sh
# Manual backup on the Kubernetes host:
sudo -n /opt/hsulab/bin/run-backup-job.sh hourly
sudo -n /opt/hsulab/bin/run-backup-job.sh daily
```

These are recoverable periodic copies, not a hot standby, synchronous replication or PostgreSQL PITR. Live daily S3 exports do not provide a global database/object transaction snapshot. Use the release stop-write checkpoint for coordinated changes.

## Restore

Retrieve a selected completed archive through the approved backup-management path into a private recovery directory. Validate transfer checksums before decrypting. Use OpenSSL 3 or later: Synology's built-in OpenSSL 1.1 cannot decrypt these CMS authenticated-enveloped AES-GCM archives.

```sh
umask 077
openssl cms -decrypt -binary -inform DER -in BACKUP.cms \
  -inkey PRIVATE_RECOVERY_KEY -out restored.tar.gz
mkdir -m 700 restore-review
tar -xzf restored.tar.gz -C restore-review
(cd restore-review && sha256sum -c SHA256SUMS)
```

Use PostgreSQL 17 to inspect and restore dumps into isolated empty databases. Each archive holds `web.dump` (`hsulab_web`), `umami.dump` (`hsulab_umami`), `portal.dump` (`hsulab_portal`) and, with Connect, `connect.dump`; `SHA256SUMS` covers every dump.

Umami (on the K3s host, Umami scaled to zero; the `umami` role exists on the instance, with the password from `umami-runtime`):

```sh
k=(sudo -n kubectl -n hsulab-production)
"${k[@]}" exec -i web-postgres-0 -- psql -X -v ON_ERROR_STOP=1 -U hsulab_web -d postgres <<'SQL'
DROP DATABASE IF EXISTS hsulab_umami WITH (FORCE);
CREATE DATABASE hsulab_umami OWNER umami;
REVOKE ALL ON DATABASE hsulab_umami FROM PUBLIC;
SQL
"${k[@]}" exec -i web-postgres-0 -- pg_restore --exit-on-error -U hsulab_web -d hsulab_umami < umami.dump
"${k[@]}" exec web-postgres-0 -- psql -X -U hsulab_web -d hsulab_umami -c 'CREATE EXTENSION IF NOT EXISTS pgcrypto SCHEMA umami'
```

The dump keeps `umami` as the owner of its schema and tables. Compare `website`, `session` and `website_event` counts with the source before scaling Umami back up. Archives taken before 2026-12-10 have no `umami.dump`: Umami's data is the `umami` schema inside `web.dump`; restore it with `pg_restore -n umami` into `hsulab_umami` as above. Restore objects with `export-s3.mjs --restore` only after explicitly configuring isolated endpoints and the three private buckets; preserve ContentType and other metadata. Do not point recovery scripts at serving storage.

Restore matching issuer/client configuration, signing keys, roles and mailbox ACLs. Compare counts/checksums and verify protected operations before switching routes. Review deletion audit records before restoring historic mailbox data to avoid resurrecting permanently deleted mail.

After restoring Portal's database while gateway agents keep running, run the apps-gateway counter step in [GATEWAY-ACCESS-PLAN.md](../../docs/GATEWAY-ACCESS-PLAN.md#after-a-database-restore) before serving traffic. Without it, protected app paths answer 503 within 300 seconds.

## Apps gateway (`*.apps.hsulab.net`)

The approved integration uses **the existing kube-system Traefik**, with an independent gateway-agent Deployment and a watched dynamic configuration volume. Follow [the shared-Traefik runbook](SHARED-TRAEFIK.md) for rendering, prerequisites, isolated acceptance and ordered rollout. The old standalone `apps-gateway` resources emitted by the initial `render.mjs` are not the deployment path for the current cluster; do not apply them or claim node ports already used by the shared ingress.

Administrators edit routes in Portal and explicitly publish a signed version. The agent retrieves it automatically, independently validates upstreams and replaces the watched file atomically. Routes use `<label>.apps.hsulab.net` over direct/VPN ingress, with existing TLS issuance; they do not use the Cloudflare Tunnel. Resolve DNS to the approved direct/VPN ingress only after separate DNS and network acceptance.

The default upstream policy requires a registered approved network, which may be public or private IPv4/IPv6. CIDRs must be canonical network addresses; wholly forbidden ranges are rejected, and broad approvals never override per-target hard-denies. Registering a network does not create or publish routes. The user-approved `GATEWAY_ALLOW_ANY_UPSTREAM=true` policy removes network registration as a prerequisite; both Portal and the agent still reject metadata, loopback, control endpoints and self-targets. Policy changes require a new signed publication. Existing NAS routes and TLS configuration must remain intact.

Authorization stays in agent memory, never a Portal request per visitor request. The signed access state is usable for at most **300 seconds from its issued timestamp**; protected access then fails closed. Unsigned empty poll responses and process restarts do not renew that age. Public routes remain available during a Portal outage. See [the access design](../../docs/GATEWAY-ACCESS-PLAN.md).

Portal refreshes route status in the background while the page is visible. Saved changes still require explicit publication; an agent acknowledgement means the published configuration was loaded, not that an application passed an end-to-end connectivity check. Versions, certificate expiry and raw agent diagnostics are available under service details.

After a healthy, applied heartbeat, reports from other agents older than 24 hours are pruned. Recent reports and diagnostics during an outage are retained; pruning does not delete routes or alter the running configuration.

The infra GitOps repository alone owns the agent's immutable image digest. Deploy a compatible Portal API first and coordinate the agent digest; the application release receiver must not also patch it. `appliedVersion` proves file replacement, not that Traefik accepted the configuration, obtained the certificate or reached the upstream. Verify those separately before enabling each actual application.

### Per-application LAN/VPN or WAN ingress

Routes select `INTERNAL` or `WAN` independently of SSO and upstream policy.
Existing database rows and older signed routes default to INTERNAL. All routers
for one application (default, path rules, disabled maintenance and login callback)
use its selected entrypoint only: `websecure` for INTERNAL, `apps-wan` for WAN.
Never forward public traffic to the shared `websecure` listener to enable WAN apps.
Keep the existing NAS routes, private VIP and shared 80/443 mappings unchanged.

`GATEWAY_WAN_ADDRESS` is an optional planned public IPv4 address on Portal.
`GATEWAY_WAN_ENABLED` defaults to false on both Portal and the agent. Saving a WAN
draft is allowed, but Portal refuses publication when the capability/address is
missing, and the agent independently refuses WAN rendering without its capability.
The UI reports this as unconfigured, not as a successful public deployment.
The confirmed planned address is `140.116.167.101`; campus inbound is not yet
accepted. Do not enable this flag merely because the address is known.

Ordered rollout:

1. Confirm the encrypted backup, apply the additive ingress-column migration and
   update Portal without publishing a new gateway version.
2. Upgrade the infra-owned agent digest to a compatible version. Older agents
   reject the new signed field and retain their last valid configuration.
3. Prepare the isolated `apps-wan` listener/private Service in the shared Traefik.
   A private ClusterIP alone is not an Internet endpoint.
4. Separately review a dedicated routable WAN ingress/NAT mapping. Do not expose
   INTERNAL routers through that mapping, reuse the shared 443 listener or change
   existing NAS/firewall rules implicitly.
5. Configure the address and capability flags only after ingress preparation.
   DNS-only A records for WAN application hostnames must point to the public
   address; the internal wildcard/private resolution remains unchanged. Route
   publication does not manage DNS, NAT or firewalls.
6. Review the per-route ingress diff, publish explicitly, and verify TLS, the
   upstream and real SSO from an external client. Confirm INTERNAL hostnames
   cannot be opened through the WAN listener, including forged Host headers.

A saved address, published signed version or ready Pod is not proof that campus
inbound connectivity works. Keep WAN disabled until that path is accepted.

### Custom domains

A route can be served at one exact host outside the route suffixes instead of
`<label>.<suffix>` (2026-12-07 for `docs.hsulab.net`; open to every route since 2026-12-08).
Rules, enforced by Portal and the agent:

- Anyone who may change a route's address may give it a custom domain (route 概覽 › 網址 ›
  自訂網域; API `customHost`). Names under `APP_ROUTE_LAB_DOMAINS` (default `hsulab.net`) only
  administrators set, change or clear (403 `custom_host_admin_only`, also for a revert).
- Refused (400): not a valid lowercase FQDN or an IP address (`custom_host_invalid`); a route
  suffix or a name under one, a lab domain's apex, or a host the platform serves itself
  (`PUBLIC_ORIGIN`, the OIDC/SAML issuers, `CONNECT_AUDIENCE`, the website, NAS, mail, S3 and
  Prometheus URLs) (`custom_host_reserved`); an INTERNAL route (`custom_host_needs_wan`: the
  DNS points at the public address, where only `apps-wan` listens). A host serves one route
  (unique, stored lowercase; 409 `hostname_exists`).
- Before a new custom domain is saved, Portal asks Cloudflare's and Google's public resolvers
  (DNS over HTTPS, 4 s; Portal's egress allows only TCP 443) and accepts only exactly one A
  record equal to `GATEWAY_WAN_ADDRESS` and no AAAA. Otherwise 422 `custom_host_dns` with
  `found`, `expected`, `reason` and `proxied` (a Cloudflare address); the editor shows it and
  `POST /api/v1/admin/app-routes/custom-host-check` is its 重新檢查. Without
  `GATEWAY_WAN_ADDRESS` custom domains are refused (`custom_host_unavailable`). Only a change
  is checked: a saved domain whose DNS later moves keeps its route.
- The signed configuration carries `customHosts` (every custom domain a served route uses) and
  the route's `host` is that name, so the Traefik router, the `X-HsuLab-Identity` `aud`, the
  `/_hsulab/` sign-in callbacks and the gateway cookies (host-only) all use it.
- TLS (agent): a name under `GATEWAY_DNS_CERT_DOMAINS` (e.g. `hsulab.net`) gets its own
  certificate from `GATEWAY_CERT_RESOLVER` (DNS-01 through Cloudflare); every other custom domain
  from `GATEWAY_HTTP_CERT_RESOLVER` (`letsencrypt-http`, HTTP-01 on the public port 80). Without
  `GATEWAY_HTTP_CERT_RESOLVER` everything uses `GATEWAY_CERT_RESOLVER`, as before. The resolver
  and the WAN `:80` challenge entrypoint are in infra-wan `public-ingress/traefik-config.yaml`.
  The certificate expiry the agent reports still covers the suffix wildcard only.

Ordered rollout (infra steps are manual and not done by Portal):

1. infra-wan: the `letsencrypt-http` resolver on Traefik and the agent's
   `GATEWAY_HTTP_CERT_RESOLVER=letsencrypt-http`, `GATEWAY_DNS_CERT_DOMAINS=hsulab.net`
   (older agents ignore both).
2. Upgrade the infra-owned agent digest to a release with this change, then Portal. Existing
   routes (`docs.hsulab.net`) keep working: their DNS is not re-checked, and `hsulab.net` keeps
   the DNS-01 resolver. `APP_ROUTE_CUSTOM_HOSTS` is no longer read; remove it from
   `portal-runtime` at leisure.
3. Check `GATEWAY_WAN_ADDRESS=140.116.167.101` on Portal (the address the editor shows).
4. Verify with an outside domain: DNS-only A record, save, then the certificate, the sign-in
   redirect and return, and `X-HsuLab-Identity` `aud` equal to the domain.

## Service status (Prometheus)

系統 › 服務狀態 reads the cluster's kube-prometheus-stack Prometheus (`monitoring` namespace, 30-day retention). Portal never probes services itself; Prometheus does, through the blackbox exporter (`http_2xx`), using the targets Portal lists.

- `PROMETHEUS_URL` (plain env on the `api` container, rendered by `render.mjs`): `http://kube-stack-prometheus-kube-prometheus.monitoring.svc:9090`. Unset, the page says monitoring is not configured.
- `PROBE_SD_TOKEN` (key in the `portal-runtime` Secret, 32+ random characters, e.g. `openssl rand -hex 32`): the bearer token Prometheus presents to `GET /api/v1/internal/probe-targets` (Prometheus `http_sd` JSON). Unset, the endpoint answers 404. Store the same value in a Secret in `monitoring` that Prometheus mounts (`prometheusSpec.secrets`); never put it in Git or in the scrape config inline.
- Targets: Portal, the website (`PROBE_WEBSITE_URL`, default `https://hsulab.net/`), NAS (`NAS_DSM_URL`), the mail Worker's `/health` when configured, and every enabled route of the last published gateway version. Labels are `id`, `name`, `kind` (`core`/`route`), optional `category` and `ingress` (`wan`/`internal`); no upstream addresses or tokens.
- The scrape job must be named `hsulab-probes`; the status API queries `probe_success`, `probe_duration_seconds` and `probe_ssl_earliest_cert_expiry` with `job="hsulab-probes"` and groups by `id`. The service detail reads median/p95 (`quantile_over_time`) and availability per slot for 24 h (15-minute slots), 7 d (2 h) or 30 d (8 h). 事件 reads `min by (id) (min_over_time(probe_success[5m])) < 1` over 30 days at a 5-minute step (failing points only), so incident times are accurate to about 5 minutes and gaps without data are not outages.
- 叢集 uses node-exporter (CPU, memory, filesystems, `device=~"(en|eth|wl).+"` network, joined to `node_uname_info`), cAdvisor via `job="kubelet",metrics_path="/metrics/cadvisor"` (container CPU and working set, `container!=""`), kube-prometheus-stack's `namespace_workload_pod:kube_pod_owner:relabel` recording rule (Deployments and StatefulSets in `hsulab-production` and `monitoring`), `kubelet_volume_stats_*{job="kubelet"}` (the apiserver job exposes duplicates with the wrong namespace) and kube-state-metrics (`hsulab-production` pods). Ranges are 24 h at 15-minute (nodes) and 30-minute (workloads) steps, at most four queries in flight.
- Network policies: `portal-app` allows egress to the Prometheus pods on 9090; `portal-api-prometheus` allows only those pods to reach API port 3001. Apply these two policies individually after review, together with the env and Secret key, then restart `deployment/portal`; do not apply the complete initial manifest.
- The API caches each Prometheus-backed answer (overview, each service × period, cluster, incidents) for 30 seconds (failures for 10) and uses a 4-second timeout per query; the dashboard re-reads every 60 seconds only while visible.

## System alerts (Alertmanager → 系統告警)

Alertmanager (kube-prometheus-stack, `monitoring`) posts warning and critical alerts to `POST /api/v1/internal/alerts` (webhook v4). Portal turns each firing group into one 系統告警 notification for active administrators, and sends 已恢復 when it resolves; repeats and retries notify nobody (state per alert fingerprint and start time in `SystemAlert`). Inbox and push are on by default, email is off (preferences are per category, so email cannot follow severity); each person switches channels in 個人設定 › 通知設定. There is no Discord/Telegram channel. Rules, routing and silences live in `hsulab-infra` (`manifests/monitoring/`).

- `ALERTMANAGER_WEBHOOK_TOKEN` (key in `portal-runtime`, 32+ characters): accepted only on that path, compared in constant time. Unset, the endpoint answers 404. The same value goes in Secret `portal-alertmanager-webhook` (key `token`) in `monitoring`, which Alertmanager mounts (`alertmanagerSpec.secrets`) and reads as `credentials_file`.
- `portal-api-alertmanager` (rendered by `render.mjs`) lets only the Alertmanager pods reach API port 3001. NetworkPolicy cannot filter paths; the token is what limits the caller to this path. The gateway agent's policy (`shared-traefik.mjs`) lets only the blackbox exporter reach `/healthz` on 8082.
- Body limit 256 KiB, at most 200 alerts per request (Alertmanager sends at most 100: `max_alerts`); anything else is 400 without detail.
- Backup Jobs keep failures for 7 days (`ttlSecondsAfterFinished`, `failedJobsHistoryLimit: 3` in `backup.mjs`), so `KubeJobFailed` stays visible instead of vanishing after an hour.

Create the secret once, after the Portal release that contains the endpoint (the value is never printed or put in a command line):

```sh
token=$(openssl rand -hex 32)
printf '{"stringData":{"ALERTMANAGER_WEBHOOK_TOKEN":"%s"}}' "$token" |
  sudo -n kubectl -n hsulab-production patch secret portal-runtime --type merge --patch-file /dev/stdin
printf %s "$token" |
  sudo -n kubectl -n monitoring create secret generic portal-alertmanager-webhook --from-file=token=/dev/stdin
unset token
sudo -n kubectl -n hsulab-production rollout restart deployment/portal
# Workstation: render (image digests as in "Deployment tooling"), review, then apply only this policy.
jq '.items[] | select(.kind == "NetworkPolicy" and .metadata.name == "portal-api-alertmanager")' \
  deploy/k8s/generated/workloads.json > /tmp/portal-api-alertmanager.json
# K3s host: sudo -n kubectl apply -f portal-api-alertmanager.json
# The gateway agent policy (shared-traefik.mjs, kube-system) is applied the same way.
```

Then apply the `hsulab-infra` monitoring change (Helm values and `PrometheusRule`; see that repo's `manifests/monitoring/README.md`). Test end to end with a synthetic alert; it reaches administrators about 30 seconds later (`group_wait`), and 已恢復 follows when it ends:

```sh
am=(sudo -n kubectl -n monitoring exec alertmanager-kube-stack-prometheus-kube-alertmanager-0 -c alertmanager --
  amtool --alertmanager.url=http://localhost:9093)
"${am[@]}" alert add HsuLabSyntheticAlert severity=warning namespace=hsulab-production \
  --annotation=title='測試告警：告警通路' --annotation=description='這是手動送出的測試告警。' \
  --annotation=hint='不用處理，幾分鐘後會自動恢復。' --end="$(date -u -d '+5 min' +%FT%TZ)"
sudo -n kubectl -n monitoring logs alertmanager-kube-stack-prometheus-kube-alertmanager-0 -c alertmanager --since=5m | grep -i portal
```

A 401 in the Alertmanager log means the two secret values differ; 404 means Portal has no token (restart `deployment/portal` after patching). Without any administrator with an active account nothing is delivered.

## Connect member key

With a member key, Portal adds a member's new Passkey to the member's HsuLab Connect chain, so the Passkey can sign at once (hsulab-connect PROTOCOL.md 12.36). Both keys are optional entries in the `portal-runtime` Secret, next to `CONNECT_SEALING_KEY`, and the API reads them through `envFrom` at startup:

| Key | Notes |
| --- | --- |
| `CONNECT_MEMBER_PUBLIC_KEYS` | every member key that Connect and the machines may trust: raw public keys, base64url, comma-separated |
| `CONNECT_MEMBER_KEY` | the one that signs: base64 PKCS#8 DER Ed25519 private key, used for nothing else; never in Git, logs or local files. Needs `CONNECT_SEALING_KEY` |

Portal does not start when the public key of `CONNECT_MEMBER_KEY` is not in `CONNECT_MEMBER_PUBLIC_KEYS`. Without `CONNECT_MEMBER_KEY`, Portal signs no such link and a device that already signs approves the Passkey instead.

Everything that reads a chain must know the member keys, because older versions refuse a chain that holds such a link. For the first key, keep this order:

1. Tag the protocol release with `memberKeys`.
2. Set `apps/dashboard/webterm.version` to that tag. An older web terminal cannot open a machine enrolled with such a chain.
3. Release Portal with that web terminal, and check that it is live.
4. Release Connect (`api` and `relay`), then update `hsulabd` on every machine.
5. Publish the public key, wait two hours, then set the private key: [Adding a member key](#adding-a-member-key).

A later key takes only step 5.

### The point of no return

**Once Portal has signed one link, neither Portal nor Connect goes back** to a release from before member keys (Portal v0.1.137, Connect v0.1.32). Fix forward instead:

- The older Portal publishes no `memberKeys`. The machines then drop the key and refuse every chain that holds such a link.
- The older Connect fails on the member's chain, and the down migration `00053` refuses to run.

Unsetting `CONNECT_MEMBER_KEY` stops new links; the ones already signed stay. Connect's database tells whether there is one (`0`: there is none):

```sh
sudo -n kubectl -n hsulab-production exec -i portal-postgres-0 -- psql -X -At -U hsulab_portal -d connect \
  -c 'SELECT count(*) FROM user_device_keys WHERE chain_seq > 0 AND signed_by_id IS NULL'
```

`hsulabd` is never downgraded, with or without such a link: v0.1.42 does not read the revocations that a newer daemon stored.

### Adding a member key

1. **Publish.** Create the key pair. Store the private key under a name that Portal does not read, and add the public key to the list:

   ```sh
   key=$(openssl genpkey -algorithm ed25519 -outform DER | base64 | tr -d '\n')
   public=$(printf %s "$key" | base64 -d | openssl pkey -inform DER -pubout -outform DER | tail -c 32 | base64 | tr '+/' '-_' | tr -d '=\n')
   listed=$(sudo -n kubectl -n hsulab-production get secret portal-runtime -o json |
     jq -r '.data.CONNECT_MEMBER_PUBLIC_KEYS // "" | @base64d')
   printf %s "$key" | jq -Rs --arg keys "${listed:+$listed,}$public" \
     '{stringData:{CONNECT_MEMBER_KEY_NEXT:.,CONNECT_MEMBER_PUBLIC_KEYS:$keys}}' |
     sudo -n kubectl -n hsulab-production patch secret portal-runtime --type merge --patch-file /dev/stdin
   unset key
   sudo -n kubectl -n hsulab-production rollout restart deployment/portal
   ```

   `GET /api/v1/connect-bridge/stream-keys` now lists it under `memberKeys`.

2. **Wait two hours.** Connect and the machines keep a key set for up to an hour. A machine that meets a link by a key it does not know drops its connections until it reads the keys again.

3. **Sign.** Make it the key that signs:

   ```sh
   sudo -n kubectl -n hsulab-production get secret portal-runtime -o json |
     jq '{data:{CONNECT_MEMBER_KEY:.data.CONNECT_MEMBER_KEY_NEXT,CONNECT_MEMBER_KEY_NEXT:null}}' |
     sudo -n kubectl -n hsulab-production patch secret portal-runtime --type merge --patch-file /dev/stdin
   sudo -n kubectl -n hsulab-production rollout restart deployment/portal
   ```

Never remove a public key from the list: links stay in a chain for good, and those it signed must keep verifying. Whoever holds a copy of an old private key can therefore still sign links that verify, so a leaked key is an incident: tell the maintainers of Connect before you replace it.

## Personal addresses DNS (Cloudflare)

Each member's prefix (個人網址) gets two wildcard records, `*.<prefix>.apps.hsulab.net` and `*.<prefix>.int.hsulab.net`, written by a Portal job in the Cloudflare zone `hsulab.net`. Without the token nothing is written: the admin status row says 未設定 and WAN member addresses fall back to per-host certificates, which internal ones may not get.

- Create the API token once in the Cloudflare dashboard (user step; never in Git or chat). Permissions: **Zone · DNS · Edit**, and **Zone Resources: Include · Specific zone · hsulab.net**. Nothing else: no account, zone-settings, or other zone permissions.
- Store it under the key `CLOUDFLARE_DNS_TOKEN` in the `portal-runtime` Secret (read through `envFrom`, the same way as the Turnstile keys), and set `CLOUDFLARE_DNS_ZONE` to `hsulab.net`. The token needs `APP_ROUTE_SUFFIX` to be set; the zone must contain both route suffixes.
- Patch without printing the value:

```sh
printf '{"stringData":{"CLOUDFLARE_DNS_TOKEN":"%s","CLOUDFLARE_DNS_ZONE":"hsulab.net"}}' "$token" |
  sudo -n kubectl -n hsulab-production patch secret portal-runtime --type merge --patch-file /dev/stdin
sudo -n kubectl -n hsulab-production rollout restart deployment/portal
```

- Records are marked with Portal's comment; Portal changes only records it marked and refuses to take over a name someone else owns (that prefix is marked with the `record_foreign` error). Reconciliation runs every 30 minutes, and a failing prefix retries with back-off (30 s, 2 min, 10 min, 30 min, then 1 h).
- Rotating the token: create a new one with the same permissions, patch the key, restart `deployment/portal`, then revoke the old token in Cloudflare.

## HsuLab Connect

Project `connect` is a release of the Connect repository (`ghcr.io/ncku-hsulab/hsulab-connect`, one image, roles `api` and `relay`). Production namespace: `hsulab-production` (final). Same Flux, receiver and backup model; Postgres is reached through NetworkPolicy.

Rendering: `CONNECT_IMAGE=ghcr.io/ncku-hsulab/hsulab-connect@sha256:... CONNECT_ACME_EMAIL=... node deploy/k8s/render.mjs` writes `generated/connect.json` only (no PriorityClass). Checks: `node deploy/k8s/check-connect.mjs`.

Release order (PROTOCOL.md 7.1) is **backup, then `hsulab-connect migrate`, then the serving pods update.** Serving pods never migrate (`CONNECT_MIGRATE=false`). Before the first Connect 2 release, install `connect-release.sh` on the idle receiver as root, mode 0700, in `/opt/hsulab/bin`. It stops and updates the API, relay and each existing `connect-gateway` or `connect-web-terminal` Deployment together. If an edge is absent, create it separately with the released image digest. Any lookup error other than NotFound stops the release before scaling. Flux still only updates the release ConfigMap.

### Topology and addresses

| Name                          | Kind / entry                                                                                         | Target                               | Notes                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `connect.hsulab.net`          | IngressRoute, entrypoint `apps-wan` (TLS, `letsencrypt`)                                             | `connect-api:8080`                   | HTTPS API                                                                                                           |
| `relay.hsulab.net`            | IngressRouteTCP, `apps-wan`, `HostSNI`, passthrough, service `proxyProtocol` v2                      | `connect-relay-tcp:443`              | TLS, WS fallback and yamux stay in the relay                                                                        |
| `10.70.50.102` UDP 443        | Service `connect-relay-udp` (LoadBalancer, class `kube-vip.io/kube-vip-class`, externalIPs, `Local`) | `connect-relay:443`                  | advertised by **kube-vip-public**, which watches all namespaces and may write only this Service (infra-wan b9c4138) |
| `connect-relay-traefik:8080`  | ClusterIP                                                                                            | relay `X-HsuLab-Route` HTTP listener | kube-system Traefik only (NetworkPolicy)                                                                            |
| `connect-relay-internal:8443` | ClusterIP                                                                                            | relay internal API (mTLS)            | `connect-api` only                                                                                                  |
| `portal-api:3001`             | existing ClusterIP                                                                                   | Portal API                           | bridge P1–P5; `connect-api` only (`portal-api-connect`)                                                             |

The relay runs one replica with Recreate (in-memory control connections and metrics). `connect-api` runs one replica.

**Relay PROXY trust.** `HSULAB_RELAY_PROXY_TRUSTED_CIDRS=10.42.0.0/16`, the cluster pod CIDR (node podCIDRs `10.42.0.0/24` and `10.42.3.0/24`, checked read-only on the cluster). The kube-system Traefik pod is `10.42.0.252`. Other peers are refused, and `/0` is refused by the server. The relay TCP 443 ingress is limited to kube-system Traefik pods.

**Environment (every name checked against the server code).**

| Workload                  | Variables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `connect-api`             | `CONNECT_LOG_LEVEL`, `CONNECT_LISTEN_ADDR`, `CONNECT_INTERNAL_LISTEN_ADDR`, `CONNECT_INTERNAL_TLS_CERT`, `CONNECT_INTERNAL_TLS_KEY`, `CONNECT_INTERNAL_CLIENT_CA`, `CONNECT_RELAY_INTERNAL_URL`, `CONNECT_RELAY_CLIENT_CERT`, `CONNECT_RELAY_CLIENT_KEY`, `CONNECT_RELAY_CA`, `CONNECT_PORTAL_ORIGIN`, `CONNECT_TOKEN_ISSUER`, `CONNECT_AUDIENCE`, `CONNECT_PUBLIC_API_BASE`, `CONNECT_TRUSTED_PROXY_CIDRS`, `CONNECT_MIGRATE=false`, `CONNECT_SSH_CA_CREATE=false`, `CONNECT_DATABASE_URL`, `HSULAB_PORTAL_BRIDGE_TOKEN`, `CONNECT_ACTION_TOKEN_KEY`, `CONNECT_SSH_CA_SEAL_KEY`, `HSULAB_PORTAL_BRIDGE_URL` |
| `connect-relay`           | `HSULAB_RELAY_LOG_LEVEL`, `HSULAB_RELAY_QUIC_ADDR`, `HSULAB_RELAY_TLS_ADDR`, `HSULAB_RELAY_TRAEFIK_ADDR`, `HSULAB_RELAY_INTERNAL_ADDR`, `HSULAB_RELAY_METRICS_ADDR`, `HSULAB_RELAY_CERT_FILE`, `HSULAB_RELAY_KEY_FILE`, `HSULAB_RELAY_INTERNAL_CERT_FILE`, `HSULAB_RELAY_INTERNAL_KEY_FILE`, `HSULAB_RELAY_INTERNAL_CLIENT_CA_FILE`, `HSULAB_RELAY_FEED_URL`, `HSULAB_RELAY_FEED_CA_FILE`, `HSULAB_RELAY_FEED_CERT_FILE`, `HSULAB_RELAY_FEED_KEY_FILE`, `HSULAB_RELAY_PROXY_TRUSTED_CIDRS`                                                                                                                   |
| `connect-migration` (Job) | `CONNECT_DATABASE_URL` (from `connect-db-owner`), `CONNECT_MIGRATIONS_DIR` (set by `connect-release.sh`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

The manifest check (`check-connect.mjs`) fails on any variable name outside these lists.

**Gateway URL.** The Portal session sets `GATEWAY_RELAY_URL` to `http://connect-relay-traefik.hsulab-production.svc.cluster.local:8080`. Traefik sends the visitor request with `X-HsuLab-Route` after its forwardAuth. The relay has no per-request authentication on this port, so it must stay reachable only from kube-system Traefik.

**Public DNS (DNS only, proxy off).** `connect.hsulab.net` A and `relay.hsulab.net` A both point to `140.116.167.101`. UniFi already forwards WAN 80/443 to `10.70.50.101`.

### Secrets (names and keys only; values are never written to Git or printed)

| Secret                                                                                                           | Keys                                                                                                                                                                                                                                | Created by                                                         |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `connect-runtime`                                                                                                | `CONNECT_DATABASE_URL` (`postgres://connect:PW@portal-postgres:5432/connect?sslmode=disable`), `CONNECT_DB_PASSWORD`, `CONNECT_ACTION_TOKEN_KEY` (`openssl rand -base64 32`), `CONNECT_SSH_CA_SEAL_KEY` (`openssl rand -base64 32`) | Operator, once                                                     |
| `connect-db-owner` | `PASSWORD`, `DATABASE_URL` (`postgres://connect_owner:PW@portal-postgres:5432/connect?sslmode=disable`); the migration Job only | Operator, once (see Security hardening) |
| `connect-portal-bridge`                                                                                          | `HSULAB_PORTAL_BRIDGE_TOKEN`                                                                                                                                                                                                        | Portal's operator path (referenced only)                           |
| `connect-cloudflare-dns`                                                                                         | `api-token`                                                                                                                                                                                                                         | Copied from `kube-system/traefik-acme-cloudflare`                  |
| `connect-internal-ca`, `connect-internal-tls`, `relay-internal-tls`, `connect-relay-client`, `relay-feed-client` | `tls.crt`, `tls.key`, `ca.crt`                                                                                                                                                                                                      | cert-manager (`connect-selfsigned` → `connect-internal-ca-issuer`) |
| `relay-public-tls`                                                                                               | `tls.crt`, `tls.key` for `relay.hsulab.net`                                                                                                                                                                                         | cert-manager, DNS-01 through `connect-letsencrypt-dns01`           |
| `connect-relay-tunnel-tls`                                                                                       | `tls.crt`, `tls.key`: the relay's inner tunnel certificate for `relay.hsulab.net`, signed by the offline tunnel CA (PROTOCOL.md 8.1a)                                                                                               | Operator (see WebSocket tunnel below)                              |
| `connect-letsencrypt-account`                                                                                    | ACME account key                                                                                                                                                                                                                    | cert-manager (automatic)                                           |
| `ghcr-pull-secret`                                                                                               | registry pull                                                                                                                                                                                                                       | existing                                                           |

The daily backup reads `connect-runtime`, `connect-portal-bridge` and `connect-internal-ca`, and includes them in the encrypted NAS archive.

### WebSocket tunnel (TLS-inspecting proxies, PROTOCOL.md 8.1a)

Clients behind egress proxies that re-sign TLS (the Codex cloud's Envoy answered 503 on `relay.hsulab.net`) reach the relay through `wss://connect.hsulab.net/v1/tunnel`. apps-wan Traefik ends the outer TLS with the existing `connect.hsulab.net` certificate and routes `/v1/tunnel` to `connect-relay-tunnel:8091`. The relay's own TLS 1.3, with the client certificate, runs inside the WebSocket. No new hostname, DNS record or public certificate is needed, and the `relay.hsulab.net` passthrough is unchanged. Order, after the relay build with the tunnel is released:

1. Make the inner certificate from the tunnel CA in the owner's login Keychain. Run this on the Mac; nothing is printed:

   ```sh
   d=$(mktemp -d); mkdir -p "$d/ca"
   cp <hsulab-connect-protocol>/pkg/transport/tunnel_ca.pem "$d/ca/ca.crt"
   security find-generic-password -s net.hsulab.connect-tunnel-ca -w | base64 -d > "$d/ca/ca.key"; chmod 600 "$d/ca/ca.key"
   (cd <hsulab-connect-protocol> && go run ./tools/tunnelcert leaf -ca "$d/ca" -out "$d/leaf" -days 730)
   ```

2. Create the Secret. The values go from the files straight to the API:

   ```sh
   cat "$d/leaf/tls.crt" | ssh hsulab-k3s 'cat > /tmp/t.crt'; cat "$d/leaf/tls.key" | ssh hsulab-k3s 'umask 077; cat > /tmp/t.key'
   ssh hsulab-k3s 'sudo kubectl -n hsulab-production create secret tls connect-relay-tunnel-tls --cert=/tmp/t.crt --key=/tmp/t.key; rm -f /tmp/t.crt /tmp/t.key'
   rm -rf "$d"
   ```

3. Apply the rendered Connect manifests (relay env, port 8091 and Secret volume, Service `connect-relay-tunnel`, NetworkPolicy port 8091, the `/v1/tunnel` rule on IngressRoute `connect-api`). A release only swaps images, so this pod-template change needs this manual apply. The relay restarts (Recreate).
4. Check: `curl -s -o /dev/null -w '%{http_code}' https://connect.hsulab.net/v1/tunnel` returns a 4xx. A plain GET is not an upgrade, and the relay counts it as `relay_tunnel_handshakes_total{result="upgrade"}`. Then `hsulab connect doctor` lists `ws-tunnel` up to `relay_hello ok`, from a normal network and from the Codex cloud.
5. Renew the leaf before it expires (730 days) with steps 1–2 and `kubectl ... create secret ... --dry-run=client -o yaml | kubectl apply -f -`; the relay reloads it without a restart.

### Rolling Connect back to v0.1.32

**Only while Portal has not signed a chain link** (see [The point of no return](#the-point-of-no-return)). After that, fix forward.

Connect v0.1.32 cannot revoke any key on the schema of `00054_revocations_per_member`. Before it starts, undo that migration and every other one after `00052` completely, newest first, with their rows in `goose_db_version`. **Never drop only the constraint:** v0.1.32 then stores revocations without a member, the migration does not run again on the way forward, and the relay forgets those revocations.

1. On the K3s host, stop every Connect Deployment that exists, so nothing writes meanwhile:

   ```sh
   for name in connect-api connect-relay connect-gateway connect-web-terminal; do
     sudo -n kubectl -n hsulab-production get deployment "$name" >/dev/null 2>&1 &&
       sudo -n kubectl -n hsulab-production scale deployment "$name" --replicas=0
   done
   sudo -n kubectl -n hsulab-production wait --for=delete pod -l 'app in (connect-api,connect-relay,connect-gateway,connect-web-terminal)' --timeout=90s
   sudo -n /opt/hsulab/bin/run-backup-job.sh daily
   ```

2. From a Connect checkout at the release that is running, run the `Down` parts in one transaction. If Portal has signed a link, `00053` fails and nothing changes:

   ```sh
   {
     echo 'BEGIN; SET ROLE connect_owner;'
     for file in $(ls -r db/migrations/0005[3-9]_*.sql); do
       version=$(basename "$file" | cut -d_ -f1)
       sed '1,/^-- +goose Down/d' "$file"
       echo "DELETE FROM goose_db_version WHERE version_id = $((10#$version));"
     done
     echo 'COMMIT;'
   } | ssh hsulab-k3s 'sudo -n kubectl -n hsulab-production exec -i portal-postgres-0 -- psql -X -v ON_ERROR_STOP=1 -U hsulab_portal -d connect'
   ```

3. Start the older image on the same Deployments with their earlier replica counts. The next release runs the migrations again and names the member of every revocation stored meanwhile.

### Decisions (recorded)

- **Namespace:** `hsulab-production` is final.
- **Plaintext in-cluster bridge:** accepted. `HSULAB_PORTAL_BRIDGE_URL=http://portal-api.hsulab-production.svc.cluster.local:3001` is plain HTTP inside the cluster, protected by the `portal-api-connect` NetworkPolicy and the bridge credential. The P1 snapshot is signed anyway. The server accepts plain HTTP only for `.svc` names. JWT issuer, JWKS and verification links stay on the public origin.
- **Public TLS and internal CA:** cert-manager v1.21.3, installed by Flux in infra-wan (done).
- **PROXY v2:** the route's service-level `proxyProtocol: {version: 2}` (decided; a ServersTransportTCP is not needed).
- **VIP owner:** kube-vip-public, all namespaces, writes only `connect-relay-udp` (infra-wan b9c4138). The second instance was removed because it deleted `.100/.101` as orphaned.
- **No PriorityClass:** default priority, as portal and web.
- **Gateway URL:** set by the Portal session.

### Open questions

None open in this section. The earlier open questions (cert-manager path, plaintext bridge, namespace, PROXY route form) are resolved above.

### Ordered runbook (current)

Step 1 is done: infra-wan is pushed, cert-manager v1.21.3 is installed, and kube-vip-public was updated (b9c4138). Check it read-only before continuing: `kubectl -n cert-manager get helmrelease cert-manager` is Ready, `kubectl get crd certificates.cert-manager.io`, and `kubectl -n kube-system get ds kube-vip-public`.

Run from the workstation unless marked **agent: ssh** (`ssh hsulab-k3s`, then `sudo -n kubectl`, context unchanged). Never print Secret values, and never apply the full initial manifest.

1. **User: GitHub** — create `ncku-hsulab/hsulab-connect` (private) and push `main` (includes `74ae3cf`). Make the GHCR packages `hsulab-connect` and `hsulab-connect-release` pullable with `ghcr-pull-secret`. Leave `PRODUCTION_DEPLOY_ENABLED` unset for now.
2. **User: tag** — tag the verified `main` commit (`./release.sh vX.Y.Z`). The release workflow builds and pushes the image and records its digest. The publish job is skipped while `PRODUCTION_DEPLOY_ENABLED` is unset. Record `CONNECT_IMAGE` (`ghcr.io/ncku-hsulab/hsulab-connect@sha256:…`).
3. **Agent: ssh** — copy only `api-token` into the issuer namespace:
   ```sh
   ssh hsulab-k3s "sudo -n kubectl -n kube-system get secret traefik-acme-cloudflare -o json" \
    | jq '{apiVersion:"v1",kind:"Secret",type:"Opaque",metadata:{name:"connect-cloudflare-dns",namespace:"hsulab-production"},data:{"api-token":.data["api-token"]}}' \
    | ssh hsulab-k3s "sudo -n kubectl apply -f -"
   ```
4. **Agent: ssh** — create `connect-runtime` (generate `CONNECT_DB_PASSWORD`, `CONNECT_ACTION_TOKEN_KEY` and `CONNECT_SSH_CA_SEAL_KEY` locally; build `CONNECT_DATABASE_URL`; apply it without printing). Then run `deploy/k8s/connect-db-bootstrap.sh`, create `connect-db-owner` and run `deploy/k8s/db-roles.sh connect` (see Security hardening).
5. **Agent: ssh** — confirm `connect-portal-bridge` exists (Portal's operator path). Stop if it does not.
6. **Agent: ssh** — pre-create the empty ConfigMap that Flux patches: `sudo -n kubectl -n hsulab-production create configmap hsulab-connect-release`.
7. **Agent** — apply only the `hsulab-connect-*` Flux delivery objects (pruning stays off):
   ```sh
   node deploy/k8s/flux.mjs | jq '{apiVersion:"v1",kind:"List",items:[.items[]|select(.metadata.name|startswith("hsulab-connect-"))]}' \
    | ssh hsulab-k3s "sudo -n kubectl apply -f -"
   ```
8. **Agent** — render with the step-2 digest and apply the namespaced resources at zero replicas, without public routes:
   ```sh
   export CONNECT_ACME_EMAIL="$(ssh hsulab-k3s "sudo -n kubectl -n kube-system get secret traefik-acme-cloudflare -o jsonpath='{.data.email}'" | base64 -d)"
   CONNECT_IMAGE=ghcr.io/ncku-hsulab/hsulab-connect@sha256:... WEB_IMAGE=... PORTAL_IMAGE=... DASHBOARD_IMAGE=... node deploy/k8s/render.mjs
   jq '.items |= map(select(.kind!="IngressRoute" and .kind!="IngressRouteTCP") | if .kind=="Deployment" then .spec.replicas=0 else . end)' \
    deploy/k8s/generated/connect.json | ssh hsulab-k3s "sudo -n kubectl apply -f -"
   ```
9. **Agent: ssh** — check that the Issuers and Certificates are Ready: `connect-internal-ca`, the internal certificates, and `connect-relay-public` (DNS-01 needs no public DNS record).
10. **Agent (or user, through `infrastructure.yml`)** — rebuild the backup image (`backup-job.sh` changed), render `backup.mjs` with its digest, apply the changed Role and CronJobs, and run `sudo -n /opt/hsulab/bin/run-backup-job.sh daily`. Require the NAS acknowledgement.
11. **Agent: ssh** — install `receive-release.sh`, `connect-release.sh` and `poll-release.sh` into `/opt/hsulab/bin` (root, mode 0700).
12. **User: UniFi** — confirm WAN UDP 443 forwards to `10.70.50.102`. TCP 443 and 80 to `10.70.50.101` are already in place. **Recommended:** exclude `10.70.50.100–102` from the DHCP range (`10.70.50.6–254`), since DHCP currently includes all three VIPs. Do not change DHCP during the release.
13. **User: Cloudflare DNS** — `connect.hsulab.net` A and `relay.hsulab.net` A to `140.116.167.101`, DNS only.
14. **Agent: ssh** — apply the public routes. They have no endpoints until the first release, so they are inert before it:
    ```sh
    jq '{apiVersion:"v1",kind:"List",items:[.items[]|select(.kind=="IngressRoute" or .kind=="IngressRouteTCP" or .kind=="Middleware")]}' \
     deploy/k8s/generated/connect.json | ssh hsulab-k3s "sudo -n kubectl apply -f -"
    ```
15. **User: release** — set `PRODUCTION_DEPLOY_ENABLED=true` in the `production` environment, then dispatch `release.yml` for the tag (manual recovery reuses the built image and publishes the `stable` metadata). The receiver warms the image and runs `connect-release.sh` (serving Deployments stopped, daily backup acknowledged, `hsulab-connect migrate` in a bounded Job, serving Deployments rolled to the image, public check on `connect.hsulab.net`, receipt recorded). Flux acknowledges the release.
16. **Agent: ssh** — verify (see below). Confirm that `kube-vip-public` advertises `10.70.50.102` for `connect-relay-udp` once the relay pod is ready.

### First-release notes (2026-11-30)

- v0.1.1's migration Job was refused by Postgres one second after start (k3s admits a new pod to NetworkPolicy allow rules a moment late). `hsulab-connect migrate` retries the first dial for 60 s since v0.1.2. A failed release ID stays "requires operator review"; a new release ID proceeds.
- Secret volumes need `fsGroup: 65532` and mode 0440 for the nonroot containers (fixed in connect.mjs).
- The SSH CA is created once: the first rollout ran with `CONNECT_SSH_CA_CREATE=true`, which was then set back to `false`. A CA already exists in the `connect` database; never re-enable creation casually (a new CA invalidates every machine's pinned CA).
- v0.1.2's receiver attempt timed out on the rollout (the two issues above, patched live), so the operator recorded the checkpoint (`state/hsulab-connect.json`, `CONNECT_IMAGE` in `config/images.env`) after verifying the live image; Flux then acknowledged it.

### Verification

```sh
# Before merge (workstation):
node deploy/k8s/check-connect.mjs && node deploy/k8s/check-receive.mjs && node deploy/k8s/check-delivery.mjs
node deploy/k8s/check-ingress.mjs && node deploy/k8s/check-tunnel-route.mjs && bun test deploy/k8s/shared-traefik.test.mjs

# On the K3s host (agent: ssh):
sudo -n kubectl -n hsulab-production get deploy connect-api connect-relay -o wide
sudo -n kubectl -n hsulab-production get svc connect-relay-udp connect-relay-traefik connect-relay-tcp
sudo -n kubectl -n hsulab-production get svc connect-relay-udp -o jsonpath='{.status.loadBalancer}'; echo
sudo -n kubectl -n hsulab-production get ocirepository,kustomization hsulab-connect-release
sudo -n kubectl -n hsulab-production get cm hsulab-connect-release -o jsonpath='{.metadata.annotations}'; echo
sudo -n kubectl -n hsulab-production get certificate,issuer
sudo -n kubectl -n kube-system logs ds/kube-vip-public --tail=50 | grep -i connect
sudo -n journalctl -u hsulab-release.service --since today --no-pager | tail -50

# From outside (after DNS and UniFi):
curl -sS -o /dev/null -w '%{http_code}\n' https://connect.hsulab.net/api/v1/machines   # expect 401
openssl s_client -connect relay.hsulab.net:443 -servername relay.hsulab.net </dev/null 2>/dev/null | openssl x509 -noout -subject -issuer -dates
```

### Agent or user steps at a glance

- **Agent (ssh):** steps 3–9, 11, 14 and 16.
- **Agent (workstation):** steps 7 and 8 (render and apply), and step 10 with the backup workflow.
- **User:** steps 1, 2, 10 (if using the backup workflow), 12, 13 and 15.

## Current limits

All workloads currently share one control-plane VM; the second worker is not running. Two Tunnel connectors do not provide host-level HA. NAS remains in the same laboratory. Thin-pool physical capacity, filesystem space, backup age and external health require monitored alerts.

The migration databases/object store and initial decrypted archive were verified. A full off-site recovery exercise, real-owner OAuth linking and real mail/attachment acceptance remain separate work. See [TODO](../../TODO.md) and [release readiness](../../RELEASE-READINESS.md).
