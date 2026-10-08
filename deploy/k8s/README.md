# Kubernetes production infrastructure

Production applications and primary data run on PVE `10.70.1.10`, VM 111, with K3s at `10.70.50.1`. NAS `10.70.0.46` stores encrypted backups and hosts the restricted release bridge. Website SSR uses Bun 1.3.14; Portal identity services use Node.js 24.20.0.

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
  Actions["GitHub hosted Actions"] --> Access["Access SSH"]
  Access --> Bridge["NAS fixed project bridge"]
  Bridge --> Receiver["K8s release receiver"]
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

`prepare-disk.sh` accepts only the specified blank disk serial and rejects existing signatures. `restore-migration.sh` accepts only empty target schemas, validates checksums, restores both databases and compares public-table counts. Do not rerun restoration against active production data.

Traefik reads stored `.yaml` configuration at startup with file watching disabled; restart the affected deployment after a reviewed ConfigMap change. Website's startup probe warms `/zh` before readiness.

The NAS deployment marker is `/volume1/hsulab-services/state/deployment-target=k8s`. Separate forced keys select a fixed receiver for each repository; arbitrary manifests, cross-project deployment and a general runner shell are not allowed. The existing read-only image-pull Secret is separate from short-lived Actions publication credentials.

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

sudo -n systemctl list-timers 'hsulab-backup*'
sudo -n systemctl show hsulab-backup@hourly.service -p Result -p ExecMainStatus
sudo -n cat /opt/hsulab/state/last-hourly-backup /opt/hsulab/state/last-daily-backup
sudo -n journalctl -u hsulab-backup@daily.service --since today --no-pager
```

A restart does not apply migrations or select a new image. Releases preload their immutable application and dashboard images before maintenance, with a bounded thirty-minute preparation deadline, then perform their own stop-write backup, migration and readiness sequence. Registry delays cannot take the current release offline during preparation. The longer preparation deadline handles the observed slow registry transfer; migration retains its separate five-minute deadline and executes only once.

Tunnel route changes make at most three attempts for transient connection, rate-limit or server failures. Each attempt reads the current configuration before changing only the selected application's service; an already-applied route requires no write. This handles an accepted Cloudflare update whose response times out without replaying stale configuration. Authentication errors, ambiguous hostnames and invalid provider responses stop deployment. The deployment lock serializes application releases; avoid concurrent manual Tunnel edits during a release.

If a Portal release is stuck waiting for a GitHub hosted runner, cancel the waiting run and dispatch the same published release from its own tag. The tag must contain the recovery trigger (v0.1.9 or later):

```sh
gh workflow run release.yml --repo ncku-hsulab/hsulab-protal --ref v0.1.9 -f version=v0.1.9 -f runner=ubuntu-latest
```

Manual recovery accepts only the GitHub hosted `ubuntu-latest`, `ubuntu-24.04` and `ubuntu-22.04` images, defaulting to the original `ubuntu-latest` selection. It requires a published, non-prerelease tag, a matching dispatch ref and successful main CI for that exact commit, then retains the existing image cache, Worker deployment, NAS backup and Kubernetes migration sequence. Dispatching from a branch is rejected so protected deployment environments retain their tag-only rules. Review the selected version and cancel the original waiting run before dispatching; the release concurrency group also serializes these runs.

## Backup policy

| Backup  | Schedule                                        | Contents                                                                   | Target RPO                        |
| ------- | ----------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------- |
| Hourly  | Minute 17 of each UTC hour                      | Both PostgreSQL logical dumps                                              | One hour                          |
| Daily   | 19:10 UTC                                       | Databases, three private S3 buckets, runtime secrets, workloads and images | One day for objects/configuration |
| Release | Before migration, with affected writers stopped | Affected project data and recovery configuration                           | Release checkpoint                |

Completed backups are stored under `/volume1/hsulab-backups/hsulab-production-DO-NOT-DELETE/{hourly,daily}`, restricted to root and retained for at least 30 days. Cleanup is confined to completed old archives in these directories.

Exports are encrypted with AES-256-GCM CMS using an RSA recovery public key. The forced NAS receiver validates bounded transfer length and SHA-256 before acknowledgement. The operator recovery private key is stored on NAS in `/volume1/hsulab-backups/hsulab-production-recovery-keys-DO-NOT-DELETE/backup-decrypt.key`, with root ownership, directory mode 700 and file mode 600. This directory is outside archive retention cleanup and is not included in application backups. Maintain an independent offline copy; key material must never enter Git. See [recovery key handover](RECOVERY-KEYS.md).

Root-only `/opt/hsulab/secrets/runtime-secrets.json` must match live runtime Secrets and is included in daily recovery archives. Update the persisted manifest and live Secret together before restarting an application.

```sh
# Manual backup on the Kubernetes host:
sudo -n /opt/hsulab/bin/backup.sh hourly
sudo -n /opt/hsulab/bin/backup.sh daily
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

## Apps gateway (`*.apps.hsulab.net`)

Admins manage routes in Portal (「應用路由」): `<label>.apps.hsulab.net` → an IP inside an approved private network, with an on/off switch, Portal listing, access (public / any account / roles), path rules (public, sign-in, sign-in or access token, token only) and a client IP allowlist. Publishing signs a version (Ed25519); the `apps-gateway` pod's agent pulls it, re-validates it, refuses older or tampered versions, and atomically rewrites Traefik's dynamic file. The last verified version is kept on the volume, so the gateway keeps serving when Portal is down or the pod restarts.

Access is decided by the agent from memory, never by Portal per request (see [the design](../../docs/GATEWAY-ACCESS-PLAN.md)). Traefik's `forwardAuth` asks the agent on loopback (`127.0.0.1:8082/check`). Portal signs an access state (gateway sessions, users' roles, access tokens, route roles) with the same Ed25519 key; database triggers bump a generation counter on every relevant change and the agent long-polls `/api/v1/gateway-agent/state`, so revocations and role changes reach the gateway within about a second. The agent keeps the last signed state in `access.json` and refuses older generations; a new agent without state denies everything. Sign-in callbacks (`/_hsulab/auth/callback`) are served by the agent, which redeems the one-time code with Portal and sets a host-only random cookie. Token usage is reported once a minute.

Traffic does **not** use the Tunnel: a DNS-only A record points at the campus public IP, NATed to the node's hostPorts 80/443. Traefik obtains one Let's Encrypt wildcard certificate for `*.apps.hsulab.net` through the Cloudflare DNS-01 challenge, which needs no inbound access.

Not yet applied. Before applying (operator steps):

1. Cloudflare DNS: `*.apps` A record → campus public IP, proxy status **DNS only**.
2. Campus firewall/NAT: inbound TCP 443 (and 80 for the HTTPS redirect) to the k3s node.
3. Confirm nothing else holds node ports 80/443 (for example k3s's bundled Traefik/ServiceLB: `kubectl -n kube-system get svc traefik`).
4. Create `/srv/hsulab-data/apps-gateway` on the data disk.
5. Create a Cloudflare API token limited to **Zone → DNS → Edit** on `hsulab.net`.
6. Generate an Ed25519 key pair (command in `.env.example`) and a random `GATEWAY_AGENT_TOKEN`. `FORWARD_AUTH_SECRET` and `GATEWAY_TOKEN_KEY` are no longer used.
7. Secrets:
   - `apps-gateway`: `ACME_EMAIL`, `CF_DNS_API_TOKEN`, `GATEWAY_AGENT_TOKEN`, `GATEWAY_CONFIG_PUBLIC_KEY`, optional `GATEWAY_BLOCKED_CIDRS`. The agent's `PORTAL_PUBLIC_ORIGIN` is set by the renderer.
   - `portal-runtime`: `APP_ROUTE_SUFFIX=apps.hsulab.net`, `GATEWAY_CONFIG_SIGNING_KEY`, the same `GATEWAY_AGENT_TOKEN`, and `GATEWAY_BLOCKED_CIDRS` including at least the node itself (`10.70.50.1/32`).
8. Deploy a Portal release containing the gateway migrations (`20261006140000_app_routes`, `20261008090000_gateway_access`, `20261008100000_gateway_access_recovery`), then apply only the new rendered resources: `Service/portal-api`, the `apps-gateway` PV/PVC, `Deployment/apps-gateway`, `NetworkPolicy/apps-gateway` and the updated `NetworkPolicy/portal-app`. Never apply the whole initial manifest to production.

The release receiver does not yet update the agent image; set `deployment/apps-gateway` container `agent` to the new Portal image whenever a release changes the gateway format or the access protocol (the API and agent must match: an old agent cannot read access state and denies everything). An older agent refuses a newer format and keeps serving its last version. Restoring Portal's database to before the gateway's applied version requires clearing the agent's `last-good.json`, because versions never go backwards.

Local evidence: `node apps/api/test/apps-gateway.e2e.ts` runs the pinned Traefik image against the real API and agent.

## Current limits

All workloads currently share one control-plane VM; the second worker is not running. Two Tunnel connectors do not provide host-level HA. NAS remains in the same laboratory. Thin-pool physical capacity, filesystem space, backup age and external health require monitored alerts.

The migration databases/object store and initial decrypted archive were verified. A full off-site recovery exercise, real-owner OAuth linking and real mail/attachment acceptance remain separate work. See [TODO](../../TODO.md) and [release readiness](../../RELEASE-READINESS.md).
