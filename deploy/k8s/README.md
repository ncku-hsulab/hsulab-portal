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

A restart does not apply migrations or select a new image. Releases preload their immutable application and dashboard images before maintenance, then perform their own stop-write backup, migration and readiness sequence. Registry delays cannot take the current release offline during preparation.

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

## Current limits

All workloads currently share one control-plane VM; the second worker is not running. Two Tunnel connectors do not provide host-level HA. NAS remains in the same laboratory. Thin-pool physical capacity, filesystem space, backup age and external health require monitored alerts.

The migration databases/object store and initial decrypted archive were verified. A full off-site recovery exercise, real-owner OAuth linking and real mail/attachment acceptance remain separate work. See [TODO](../../TODO.md) and [release readiness](../../RELEASE-READINESS.md).
