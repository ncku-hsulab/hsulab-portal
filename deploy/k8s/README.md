# Kubernetes production infrastructure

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

`prepare-disk.sh` accepts only the specified blank disk serial and rejects existing signatures. `restore-migration.sh` accepts only empty target schemas, validates checksums, restores both databases and compares public-table counts. Do not rerun restoration against active production data.

Traefik reads stored `.yaml` configuration at startup with file watching disabled; restart the affected deployment after a reviewed ConfigMap change. Website's startup probe warms `/zh` before readiness.

`flux.mjs` renders only project release sources, scoped service accounts/RBAC and Kustomizations. Each account can patch its pre-created release ConfigMap, and cannot apply application workloads, Secrets, RBAC or storage. Pruning is disabled. Flux does not fight the receiver's stopped-writer maintenance state. The existing read-only registry Secret is used only inside the cluster. `hsulab-release.timer` checks requests locally each minute; the receiver never executes code or manifests supplied by an artifact. An interrupted/failed attempt requires operator review, while an already completed release is a no-op.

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
| Hourly  | CronJob at minute 17 of each UTC hour           | Both PostgreSQL logical dumps                                              | One hour                          |
| Daily   | CronJob at 19:10 UTC                            | Databases, three private S3 buckets, runtime secrets, workloads and images | One day for objects/configuration |
| Release | Before migration, with affected writers stopped | Affected project data and recovery configuration                           | Release checkpoint                |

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

Use PostgreSQL 17 to inspect and restore dumps into isolated empty databases. Restore objects with `export-s3.mjs --restore` only after explicitly configuring isolated endpoints and the three private buckets; preserve ContentType and other metadata. Do not point recovery scripts at serving storage.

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

## Service status (Prometheus)

系統 › 服務狀態 reads the cluster's kube-prometheus-stack Prometheus (`monitoring` namespace, 30-day retention). Portal never probes services itself; Prometheus does, through the blackbox exporter (`http_2xx`), using the targets Portal lists.

- `PROMETHEUS_URL` (plain env on the `api` container, rendered by `render.mjs`): `http://kube-stack-prometheus-kube-prometheus.monitoring.svc:9090`. Unset, the page says monitoring is not configured.
- `PROBE_SD_TOKEN` (key in the `portal-runtime` Secret, 32+ random characters, e.g. `openssl rand -hex 32`): the bearer token Prometheus presents to `GET /api/v1/internal/probe-targets` (Prometheus `http_sd` JSON). Unset, the endpoint answers 404. Store the same value in a Secret in `monitoring` that Prometheus mounts (`prometheusSpec.secrets`); never put it in Git or in the scrape config inline.
- Targets: Portal, the website (`PROBE_WEBSITE_URL`, default `https://hsulab.net/`), NAS (`NAS_DSM_URL`), the mail Worker's `/health` when configured, and every enabled route of the last published gateway version. Labels are `id`, `name`, `kind` (`core`/`route`), optional `category` and `ingress` (`wan`/`internal`); no upstream addresses or tokens.
- The scrape job must be named `hsulab-probes`; the status API queries `probe_success`, `probe_duration_seconds` and `probe_ssl_earliest_cert_expiry` with `job="hsulab-probes"` and groups by `id`. The service detail reads median/p95 (`quantile_over_time`) and availability per slot for 24 h (15-minute slots), 7 d (2 h) or 30 d (8 h). 事件 reads `min by (id) (min_over_time(probe_success[5m])) < 1` over 30 days at a 5-minute step (failing points only), so incident times are accurate to about 5 minutes and gaps without data are not outages.
- 叢集 uses node-exporter (CPU, memory, filesystems, `device=~"(en|eth|wl).+"` network, joined to `node_uname_info`), cAdvisor via `job="kubelet",metrics_path="/metrics/cadvisor"` (container CPU and working set, `container!=""`), kube-prometheus-stack's `namespace_workload_pod:kube_pod_owner:relabel` recording rule (Deployments and StatefulSets in `hsulab-production` and `monitoring`), `kubelet_volume_stats_*{job="kubelet"}` (the apiserver job exposes duplicates with the wrong namespace) and kube-state-metrics (`hsulab-production` pods). Ranges are 24 h at 15-minute (nodes) and 30-minute (workloads) steps, at most four queries in flight.
- Network policies: `portal-app` allows egress to the Prometheus pods on 9090; `portal-api-prometheus` allows only those pods to reach API port 3001. Apply these two policies individually after review, together with the env and Secret key, then restart `deployment/portal`; do not apply the complete initial manifest.
- The API caches each Prometheus-backed answer (overview, each service × period, cluster, incidents) for 30 seconds (failures for 10) and uses a 4-second timeout per query; the dashboard re-reads every 60 seconds only while visible.

## HsuLab Connect

Project `connect` is a release of the Connect repository (`ghcr.io/ncku-hsulab/hsulab-connect`, one image, roles `api` and `relay`). Its resources are in namespace `hsulab-production` (decided: same Flux, receiver and backup model; Postgres via NetworkPolicy). Rendering: `CONNECT_IMAGE=ghcr.io/ncku-hsulab/hsulab-connect@sha256:... CONNECT_ACME_EMAIL=... node deploy/k8s/render.mjs` writes `generated/connect.json` (namespaced) and `generated/connect-cluster.json` (PriorityClass). Static checks: `node deploy/k8s/check-connect.mjs`.

Topology: `connect.hsulab.net` is an apps-wan IngressRoute to `connect-api:8080`. `relay.hsulab.net` is an apps-wan IngressRouteTCP with SNI passthrough to `connect-relay-tcp:443`. QUIC is a UDP 443 LoadBalancer on VIP `10.70.50.102`. The relay runs one replica with Recreate, because control connections and the metrics ring are in memory. `connect-api` also runs one replica until its multi-replica behavior is verified.

### Secrets (names only; values are never written to Git or printed)

| Secret | Keys | Created by |
|---|---|---|
| `connect-runtime` | `CONNECT_DATABASE_URL` (`postgres://connect:PW@portal-postgres:5432/connect?sslmode=disable`), `CONNECT_DB_PASSWORD`, `CONNECT_ACTION_TOKEN_KEY` (`openssl rand -base64 32`), `CONNECT_SSH_CA_SEAL_KEY` (`openssl rand -base64 32`) | Operator, once. `CONNECT_DB_PASSWORD` is the `connect` role password. |
| `connect-portal-bridge` | `HSULAB_PORTAL_BRIDGE_TOKEN` | Portal's own operator path. This release only references it. |
| `connect-cloudflare-dns` | `api-token` (Cloudflare token, Zone:DNS:Edit on the hsulab.net zone) | User creates the token. Operator stores it. |
| `connect-internal-ca`, `connect-internal-tls`, `relay-internal-tls`, `connect-relay-client`, `relay-feed-client` | cert-manager `tls.crt`/`tls.key`/`ca.crt` | cert-manager, from `connect-selfsigned` and `connect-internal-ca-issuer` |
| `relay-public-tls` | cert-manager `tls.crt`/`tls.key` for `relay.hsulab.net` | cert-manager, DNS-01 through `connect-letsencrypt-dns01` |
| `connect-letsencrypt-account` | ACME account key | cert-manager (automatic) |
| `ghcr-pull-secret` | existing registry pull | existing |

The daily backup reads `connect-runtime`, `connect-portal-bridge` and `connect-internal-ca` (added to the Role and `backup-recovery.mjs`). It includes them in the encrypted NAS archive.

### Blockers found in the 2026-11-30 cluster inspection (must be resolved before the first release)

1. **kube-vip only watches kube-system.** `kube-vip-public` runs with `svc_namespace=kube-system`. A LoadBalancer Service in `hsulab-production` (the relay VIP `10.70.50.102`) gets no address. The options are to change that setting to cover `hsulab-production` (affects the public VIPs `.100`/`.101` too), to run a second kube-vip scoped to `hsulab-production`, or to move the relay. This is a cluster decision and is not applied.
2. **cert-manager is not installed** (no `cert-manager.io` CRDs). The relay certificate and the internal CA depend on it. Installing it is a new cluster component and needs approval.
3. **`hsulab-connect migrate` does not exist.** Connect runs goose on `api` startup today (`CONNECT_MIGRATE`). `connect-release.sh` runs the subcommand in a bounded Job. The subcommand belongs in `hsulab-connect/cmd/` and must be added by its owner first. Until then the release fails at migration with maintenance left stopped, so do not run a Connect release.
4. **The relay does not parse PROXY protocol.** Traefik TCP passthrough hides the client IP, and the relay's per-source-IP limit would see only Traefik's pod address. Either the relay adds PROXY protocol v2 support with a Traefik `ServersTransportTCP` proxyProtocol setting, or the limit moves elsewhere. This needs a relay change in Connect.
5. **One Portal origin in code.** `CONNECT_PORTAL_ORIGIN` drives both the bridge P1–P5 and JWKS/JWT. The protocol document describes a separate internal origin. This release uses `https://portal.hsulab.net`, which works with the code as written.
6. **Backup image must be rebuilt** (`backup-job.sh` now dumps `connect`). Build it through `infrastructure.yml`, render the CronJobs with the new digest, and apply only the changed CronJobs and Role.
7. **Connect role `statement_timeout 5s`** also applies to goose migrations. A slow migration will fail. Either give the migration Job its own timeout setting or raise the timeout for that run.
8. **WAN inbound is not yet accepted** (see the gateway section above). Do not publish the public DNS records until it is.
9. **PriorityClass** `hsulab-connect` (-10, below Portal and Traefik) is cluster-scoped. Apply it with `connect-cluster.json` after review.
10. Connect's `docs/PROTOCOL.md` section 7 names a separate `hsulab-connect` namespace. The decision for this release is `hsulab-production`, which keeps the Flux, receiver and backup model.

### Gateway relay address

`GATEWAY_RELAY_URL` belongs to infra-wan and is not changed here. Do not point the gateway at the internal relay API. It is mTLS-only for connect-api, and it is not an HTTP endpoint for the gateway. The public relay address is `relay.hsulab.net:443` (TCP passthrough, WS fallback) and QUIC is on `10.70.50.102:443/udp`. The in-cluster name for internal use is `connect-relay-internal.hsulab-production.svc.cluster.local:8443`. Confirm with the coordinator which one `GATEWAY_RELAY_URL` must use.

### (a) Operator steps through `ssh hsulab-k3s` (`sudo -n kubectl`, context unchanged)

Work on the K3s host. Never print Secret values. Never apply the full initial manifest.

1. Confirm blockers 1–3 are resolved. Stop if they are not.
2. Install cert-manager as approved, and create the Secret `connect-cloudflare-dns` from the user's token (`kubectl create secret generic connect-cloudflare-dns --from-literal=api-token=... --dry-run=client -o yaml | kubectl apply -f -`, with the value read from a private file).
3. Create `connect-runtime` the same way: generate `CONNECT_DB_PASSWORD`, `CONNECT_ACTION_TOKEN_KEY` and `CONNECT_SSH_CA_SEAL_KEY`, and build `CONNECT_DATABASE_URL` from the password. Then run `deploy/k8s/connect-db-bootstrap.sh`. It creates the role and the `connect` database idempotently.
4. Confirm `connect-portal-bridge` exists (Portal operator path). Do not create it here.
5. Pre-create the empty release ConfigMap that Flux patches: `kubectl -n hsulab-production create configmap hsulab-connect-release`.
6. Apply only the Connect delivery objects from `node deploy/k8s/flux.mjs` (names starting with `hsulab-connect-`): ServiceAccount, Role, RoleBinding, OCIRepository, Kustomization. Pruning stays off.
7. Render with the published digest, then apply the namespaced resources with replicas set to 0 and no public routes yet: `jq '.items |= map(if .kind=="Deployment" then .spec.replicas=0 else . end | select(.kind!="IngressRoute" and .kind!="IngressRouteTCP"))' generated/connect.json | kubectl apply -f -`.
8. Apply the cluster-scoped PriorityClass from `generated/connect-cluster.json`, after review.
9. Copy `receive-release.sh`, `connect-release.sh`, `poll-release.sh` to `/opt/hsulab/bin` (root, mode 0700). Leave the existing `hsulab-release.timer` running.
10. Rebuild and apply the backup changes (blocker 6). Run `sudo -n /opt/hsulab/bin/run-backup-job.sh daily` and require the NAS acknowledgement before any Connect release.
11. After the first Connect release succeeds, apply the two route objects (`IngressRoute`, `IngressRouteTCP`) from `connect.json`. Check the Traefik apps-wan entrypoints first, then apply the public routes only after DNS (user step) is set.

### (b) User-only steps

1. **UniFi**: forward WAN UDP 443 to `10.70.50.102`. Keep the existing WAN TCP 443 to `10.70.50.101`.
2. **Cloudflare DNS (hsulab.net, DNS only, proxied off)**: `connect.hsulab.net` A to the planned WAN address (blocked until campus inbound is accepted). `relay.hsulab.net` A to the same WAN address, proxied **false** (passthrough and QUIC cannot be proxied).
3. **Cloudflare API token** with Zone:DNS:Edit for the hsulab.net zone. This is needed for cert-manager DNS-01.
4. **GitHub**: create `ncku-hsulab/hsulab-connect` (private). Push `main` after review. Set environment variable `PRODUCTION_DEPLOY_ENABLED` in the `production` environment only when ready to release. Ensure the `ghcr.io/ncku-hsulab/hsulab-connect` and `hsulab-connect-release` packages can be pulled with the existing `ghcr-pull-secret`.
5. Choose the Let's Encrypt contact address for `CONNECT_ACME_EMAIL`.
6. Approve the cluster changes listed under blockers 1, 2 and 9.

### (c) Verification

```sh
# From the repo, before publishing:
node deploy/k8s/check-connect.mjs
node deploy/k8s/check-receive.mjs && node deploy/k8s/check-delivery.mjs && node deploy/k8s/check-ingress.mjs
bash -n deploy/k8s/connect-release.sh deploy/k8s/receive-release.sh

# On the K3s host:
sudo -n kubectl -n hsulab-production get deploy connect-api connect-relay -o wide
sudo -n kubectl -n hsulab-production get ocirepository hsulab-connect-release kustomization hsulab-connect-release
sudo -n kubectl -n hsulab-production get cm hsulab-connect-release -o jsonpath='{.metadata.annotations}'; echo
sudo -n kubectl -n hsulab-production get certificate
sudo -n kubectl -n hsulab-production get svc connect-relay-quic -o wide   # EXTERNAL-IP 10.70.50.102
sudo -n journalctl -u hsulab-release.service --since today --no-pager | tail -50

# From outside (after DNS and UniFi):
curl -sS -o /dev/null -w '%{http_code}\n' https://connect.hsulab.net/api/v1/machines   # expect 401
openssl s_client -connect relay.hsulab.net:443 -servername relay.hsulab.net </dev/null 2>/dev/null | openssl x509 -noout -subject -issuer -dates
```

## Current limits

All workloads currently share one control-plane VM; the second worker is not running. Two Tunnel connectors do not provide host-level HA. NAS remains in the same laboratory. Thin-pool physical capacity, filesystem space, backup age and external health require monitored alerts.

The migration databases/object store and initial decrypted archive were verified. A full off-site recovery exercise, real-owner OAuth linking and real mail/attachment acceptance remain separate work. See [TODO](../../TODO.md) and [release readiness](../../RELEASE-READINESS.md).
