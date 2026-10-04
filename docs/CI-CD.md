# CI/CD and releases

Each repository has its own `ci.yml`, `release.yml`, `release.sh` and release history. GitHub hosted runners build the images; production compute and data run in Kubernetes. NAS supplies the restricted deployment bridge and encrypted backup storage.

## CI

Main pushes and pull requests run pinned Node.js and Bun versions, a frozen dependency install, native dependency audit, formatting, lint, types, tests and a production build. Database and S3 integration checks use isolated service containers.

Bun's download cache key includes the runner OS, Bun version and `bun.lock` hash. BuildKit uses GitHub Actions cache with separate scopes for the website, Portal API and dashboard. Failed deployment retries reuse the already-published immutable images.

Actions are pinned to commit SHAs. Checkout does not retain credentials. Image publication uses the workflow's short-lived `GITHUB_TOKEN`; runtime signing keys and OAuth secrets are not build inputs.

## Publish a release

Run from the repository being released:

```sh
git status --short
git push origin HEAD:main
gh run list --workflow ci.yml --branch main --event push --commit "$(git rev-parse HEAD)"
# Wait for the latest CI run for this exact commit to complete successfully.
./release.sh vMAJOR.MINOR.PATCH --dry-run
./release.sh vMAJOR.MINOR.PATCH
```

Use an unused semantic version. The script rejects dirty or unpushed checkouts and missing, failed or mismatched CI. The release workflow independently checks the same release commit. Publishing a tag does not prove deployment succeeded; check the deploy job.

## Workflow gates and credentials

| Setting                              | Purpose                                                   |
| ------------------------------------ | --------------------------------------------------------- |
| `PRODUCTION_DEPLOY_ENABLED=true`     | Enable the Kubernetes deploy job                          |
| `NAS_DEPLOY_ENABLED=false`           | Keep the legacy NAS application deployment disabled       |
| GitHub environment `nas`             | Existing Access and forced-command SSH bridge credentials |
| `MAIL_WORKER_DEPLOY_ENABLED=true`    | Enable Portal's Worker deployment job                     |
| GitHub environment `cloudflare-mail` | Restricted Workers deployment token                       |
| `CLOUDFLARE_MAIL_API_TOKEN`          | Worker deployment only; never an application mail token   |

The `nas` environment name identifies the bridge, not the application runtime. SSH enforces host-key checking, separate fixed project commands and restricted source addresses. The runner cannot submit arbitrary manifests or a general remote shell.

## Deployment sequence

1. Verify exact-commit CI; build and publish immutable `@sha256:` image references.
2. Serialize deployment with the fixed receiver's lock.
3. Preload every release image in a bounded Job while the current application remains available.
4. Put the affected application into maintenance and stop its writers.
5. Export database, private S3 and recovery configuration; encrypt and transfer to NAS.
6. Require NAS acknowledgement, transfer length and checksum before migration.
7. Apply the affected project's Prisma migrations in a bounded Kubernetes Job.
8. Update that project's images; wait for readiness and public health checks.
9. Restore the application route and record the current and previous deployment state.

Portal publishes outgoing and inbound Workers before its application deployment. Existing Worker application secrets are retained.

Image preparation has a separate 15-minute deadline; failure leaves the running release unchanged. If backup fails before migration, resume the unchanged version and reject the deployment. Migration or image-update failure requires review; never automatically restore a database or retry a failed migration. A Job that expired before its container started can be recreated only after retaining its failure record and confirming no migration ran. An image rollback is safe only when the schema remains compatible.

## Diagnose or retry

```sh
gh run list --repo ncku-hsulab/hsulab-web --workflow release.yml --limit 3
gh run list --repo ncku-hsulab/hsulab-protal --workflow release.yml --limit 3
gh run view RUN_ID --repo REPOSITORY --log-failed
# Retry only after reviewing the failure:
gh run rerun RUN_ID --failed --repo REPOSITORY
```

Current workload state, backup age and migration Job status are stronger evidence than a published image. Use the [Kubernetes runbook](../deploy/k8s/README.md) for operational checks and recovery.
