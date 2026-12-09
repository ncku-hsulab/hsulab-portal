# CI/CD and releases

Each repository has independent CI, immutable images, `release.sh` and release history. GitHub hosted Actions builds and publishes; existing Flux controllers in K3s pull production release metadata from GHCR. Actions contains no NAS address, NAS credential or cluster SSH connection.

## CI and caching

Main pushes and pull requests use pinned Node.js/Bun, frozen dependencies, audit, formatting, lint, types, tests and production builds. Integration checks use isolated services. Bun's cache includes OS, version and lock hash. BuildKit scopes separate website, Portal API, dashboard and infrastructure images. Actions and the mise setup action are pinned to commit SHAs; Flux CLI is pinned to 2.9.6. Publication uses the short-lived `GITHUB_TOKEN`; runtime keys are never build inputs.

Run `mise run ci` locally before pushing. Portal runs independent checks across the available CPUs, using one database per database check and a separate temporary directory per step. The runner installs dependencies and generates the Prisma client first. It migrates a PostgreSQL template before cloning the test databases, and finishes the dashboard build before the browser checks. The gateway latency measurement and the route history load test run alone. Set `CI_JOBS=1` to run every step serially.

A successful workflow records the Git tree it verified. CI links to that run when the same tree comes back, including on main after a merge with the same tree. Documentation-only changes can reuse their verified base. Docs read by tests and generated contracts still trigger full checks. A manual CI dispatch runs every check.

## Publish

```sh
git status --short
git push origin HEAD:main
gh run list --workflow ci.yml --branch main --event push --commit "$(git rev-parse HEAD)"
# Wait for successful CI for this exact commit.
./release.sh vMAJOR.MINOR.PATCH --dry-run
./release.sh vMAJOR.MINOR.PATCH
```

The script rejects dirty/unpushed checkouts, reused versions and unsuccessful exact-commit CI. The release workflow checks CI independently. It publishes digest-pinned application images and a small private OCI artifact containing only validated project/version/image metadata, then promotes the artifact's `stable` tag. Portal deploys its Workers before promotion and preserves their secrets.

`PRODUCTION_DEPLOY_ENABLED=true` permits promotion in the `production` environment. `MAIL_WORKER_DEPLOY_ENABLED=true` enables Portal's `cloudflare-mail` job with its separate restricted `CLOUDFLARE_MAIL_API_TOKEN`. No SSH, kubeconfig or backup credential belongs in GitHub. Cluster registry access remains read-only.

## Pull and deployment

1. Flux checks each project's `OCIRepository` every minute using the existing registry pull Secret.
2. Its scoped service account patches only the pre-created project release ConfigMap. Pruning is disabled; application workloads, storage and Secrets are outside its permissions.
3. A local systemd timer on the K3s host checks requests every minute and invokes the existing serialized release receiver. No incoming webhook or remote shell is required.
4. Preload images while the serving release remains available, with a separate thirty-minute deadline.
5. Enable maintenance and stop the affected writers.
6. Create a daily Kubernetes backup Job. Export databases, private S3 and live recovery configuration, encrypt them and require validated backup-receiver acknowledgement.
7. Run the affected Prisma migration once in a bounded Job, with database readiness checked first.
8. Update images, restore writers and wait for readiness, public health and OIDC discovery where applicable.
9. Restore the route, save the receiver checkpoint and acknowledge the exact release ID. Flux marks its project Kustomization ready only after that acknowledgement. The receiver uses Flux's [documented field manager](https://fluxcd.io/flux/components/kustomize/kustomizations/#override), `flux-client-side-apply`, so subsequent reconciliations preserve the runtime acknowledgement.

Flux does not directly reconcile serving Deployments, so it cannot undo the maintenance checkpoint before backup/migration. Application and data remain on K3s. NAS stores encrypted recovery archives using the existing fixed upload receiver; its folders, original accounts, data and ACLs are unchanged.

For direct public ingress, the receiver verifies the application's Traefik Ingress and uses the Service endpoint shutdown and restart as the maintenance window. Tunnel route changes apply to installations without that Ingress.

## Backup scheduling

Kubernetes CronJobs run database backups at minute 17 of each hour and complete backups at 19:10 UTC (03:10 Asia/Taipei). They use the existing dedicated export PVC, a shared filesystem lock, non-root containers and a read-only recovery service account. No application PV or host directory is mounted. Encryption and transfer credentials stay in the cluster's backup target Secret; the recovery private key remains outside Kubernetes. Transfer failure retains the encrypted file and does not advance the success marker.

The release backup is a separate Job created from the daily CronJob template. Its success is required before migration. A failed pre-migration backup resumes the unchanged release; a failed/interrupted migration or rollout requires operator review and does not replay automatically. Never automatically restore a database to roll back application code.

## Inspect or recover

```sh
gh run list --repo ncku-hsulab/hsulab-web --workflow release.yml --limit 3
gh run list --repo ncku-hsulab/hsulab-portal --workflow release.yml --limit 3
gh run view RUN_ID --repo REPOSITORY --log-failed

# On the K3s host, through the authenticated operator path:
sudo -n kubectl -n hsulab-production get ocirepositories,kustomizations
sudo -n kubectl -n hsulab-production get cronjobs,jobs
sudo -n journalctl -u hsulab-release.service --since today --no-pager
```

Publishing is asynchronous: Actions success means the artifact was published, not that production updated. Check the project's Flux readiness, receiver checkpoint, deployment image and backup Job.

For a previously published version, dispatch `release.yml` from `main` with that version. It checks the published non-prerelease tag and its successful exact-commit CI, reuses existing images and promotes the selected metadata. Manual recovery preserves the already deployed Workers. A rollback requires schema and Worker compatibility. After reviewing a failed/interrupted deployment, remove only its `/opt/hsulab/state/PROJECT-flux-attempt` marker to permit another attempt. Review migration Job state first; do not erase migration failure records.

The separate infrastructure workflow builds the backup image with a dedicated cache. It records the immutable digest and does not apply cluster resources. Updating backup infrastructure requires a targeted operator change and successful backup acceptance; never reapply the initial workload manifest to production. See the [Kubernetes runbook](../deploy/k8s/README.md).
