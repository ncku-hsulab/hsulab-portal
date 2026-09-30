# NAS release deployment

Targets: private repositories `ncku-hsulab/hsulab-web` and `ncku-hsulab/hsulab-protal`, Synology NAS `10.70.0.46`, domains `hsulab.net` and `protal.hsulab.net`. The `protal` spelling is intentional.

Both repositories use Bun 1.3.14 and frozen `bun.lock` installs. The website builds and serves SSR with Bun. Portal's existing OIDC/SAML service stays on Node 24.20.0: oidc-provider reports Bun as an unsupported runtime. Website tests using Node module hooks also retain Node. These compatibility paths are explicit, not a claim of an all-Bun runtime.

## Release

From either repository:

```sh
./release.sh v0.1.0 --dry-run
./release.sh v0.1.0
```

The script requires a clean, committed checkout already pushed to `origin/main`, fetches existing tags, checks and builds, then publishes an annotated tag and GitHub Release. If release publication fails after tag push, retry `gh release create v0.1.0 --verify-tag --generate-notes`; do not create or move the tag again. Versions must be new `vMAJOR.MINOR.PATCH` tags. Publishing a release through GitHub also triggers this pipeline.

Actions runs CI against isolated PostgreSQL, builds Linux/amd64 images on GitHub-hosted runners and pushes to GHCR. Bun's download cache is keyed by runtime and lockfile; BuildKit's GitHub cache is scoped per image. Deployment consumes the build's exact digest, never `latest`. Prereleases build images but do not deploy. Two repository-scoped NAS runner containers execute only the trusted release deployment jobs; PR checks run in GitHub. Action dependencies are pinned to commit SHAs.

`NAS_DEPLOY_ENABLED` must equal `true` in each GitHub repository before deployments are queued. Leave it unset until the NAS setup, secrets and runner registration are verified. The `nas` environment is used for deployment records. Publishing alone is not evidence that the NAS updated: inspect the Actions deploy job and NAS health.

## Persistent layout

```text
/volume1/hsulab-services/
  settings.env                     non-secret deployment settings
  secrets/                         mode 700; individual files mode 600
    infra.env                      database and S3 credentials
    hsulab-web.env                 website runtime configuration
    hsulab-protal.env              Portal runtime configuration and persistent signing keys
    tunnel-token                   Cloudflare token, never a GitHub secret
    runner-web-token               short-lived registration token
    runner-portal-token            short-lived registration token
  persistent/
    hsulab-web/postgresql/17/
    hsulab-web/s3/
    hsulab-protal/postgresql/17/
    runners/hsulab-web/
    runners/hsulab-protal/
  backups/<repository>/<UTC timestamp>-<version>/
  releases/<repository>/<version>/  compose, exact image digests, deployment timestamp
  state/                           last successful version and previous version
  config/                          infrastructure compose and Traefik file provider
  bin/deploy.sh                    trusted deployment entry point
```

Database and S3 volumes are external Docker volumes named `hsulab-web-postgresql-17-DO-NOT-DELETE`, `hsulab-protal-postgresql-17-DO-NOT-DELETE`, and `hsulab-web-s3-DO-NOT-DELETE`. Their local driver binds the explicit NAS directories above. Compose does not own their lifecycle; `down -v` does not delete these external volumes. No release script invokes `down`, `prune` or data deletion. Names and labels do not prevent a NAS administrator from deleting files; configure a DSM shared folder/snapshot policy for this directory and keep an independent backup. Database dumps and S3 archives on the same NAS are useful recovery points, not disaster recovery.

## First setup

1. Inventory existing NAS containers, routes, networks and volumes with administrator access. Confirm the proposed `172.29.46.0/24` and `172.29.47.0/29` do not overlap. Adjust `deploy/nas/settings.env.example` if necessary. Do not reuse or move unrelated NAS data.
2. Create the dedicated storage root and private secrets directory. Copy the settings and infra templates and fill unique random credentials. Settings are sourced by shell scripts, so keep them trusted and use shell-safe values; random hex works for database/S3 credentials. Store application configuration from each repository's `.env.example` separately. Set website `DATABASE_URL` to `postgresql://hsulab_web:<password>@hsulab-web-postgres:5432/hsulab_web`, S3 endpoint to `http://hsulab-web-s3:9000`, bucket to `hsulab-web-media`, origin to `https://hsulab.net`, and Portal link to `https://protal.hsulab.net`. Set Portal database to `postgresql://hsulab_protal:<password>@hsulab-protal-postgres:5432/hsulab_protal`, public origin and OIDC issuer to `https://protal.hsulab.net`.
3. Generate new persistent OTP/session/MFA/OIDC keys for this deployment. OIDC needs a private JWKS, storage key, cookie keys and exact website confidential client callback `https://hsulab.net/auth/callback`. Keep the matching client secret in each application env file. Do not copy development secrets or rotate keys on every release. Register the website application/roles through the existing Portal management flow; static OIDC client configuration alone does not grant application access. Initial admin identity, SMTP credentials and real OAuth applications require the user's actual configuration. No sample users or Mailpit are deployed.
4. Copy `deploy/nas/` to a private NAS setup directory and run `sudo bash setup.sh`. This installs infrastructure and the trusted deployment script. It refuses a pre-existing persistent volume pointing to a different path. RustFS storage is assigned to its container UID 10001. No application/data ports are published on the NAS.
5. Create or reuse a remotely managed Cloudflare Tunnel. Store its token in `secrets/tunnel-token`; route **both** public hostnames to `http://traefik:8080`. Keep Cloudflare's visitor-IP headers enabled and Pseudo IPv4 in a mode that does not overwrite visitor addresses. Keep the bucket and S3 console private. After adding the token, run the infrastructure compose `up -d cloudflared` using both env files. DNS/Tunnel changes must target the actual account and zone; these files do not create them automatically.
6. Build the NAS runner image from `runner.Dockerfile`, using Linux/amd64. Obtain short-lived registration tokens with `gh api --method POST repos/ncku-hsulab/hsulab-web/actions/runners/registration-token --jq .token` and the equivalent Portal endpoint; transfer them directly to the corresponding private files without printing or committing them. Start `runners.yaml` with the settings env. These runners have Docker access, which is administrator-equivalent: keep the repositories private, trust release/workflow writers, and never run untrusted PR jobs on them. Runner state/registration survives restart; expired initial tokens are not reused once registered. Upgrade the runner image deliberately when GitHub requires an update.
7. Verify both runners are online and the infrastructure is healthy. Enable `NAS_DEPLOY_ENABLED` in each repo, publish a release, and inspect the full deploy result. Create the actual initial admin using the existing one-time `bootstrap` command only after database migration and SMTP setup. Existing security acceptance gaps in README/REQUIREMENTS remain; CI/CD does not close them.

## Update and recovery

Deployment serializes updates on this NAS, pulls immutable images, stops the application's writers, writes and lists a PostgreSQL custom-format dump, and for the website stops RustFS while archiving its data. It restarts storage, runs `prisma migrate deploy`, starts the new app with Compose health checks, verifies database connectivity, then records success. A backup failure restarts the existing app; a migration or health failure leaves the app stopped and preserves the last successful version record. Inspect failed migration state before proceeding.

Rolling an image back does not reverse schema changes. Restore/repair migrations explicitly during maintenance; never automatically restore a database over new writes. Backups, runtime signing keys, role/application setup and S3 must be included in the recovery plan. The runnable `bun deploy/nas/check-deploy.mjs` checks command ordering and failure-state handling with a fake Docker daemon; it does not prove real NAS migration, restore, external IP forwarding or Tunnel reachability.

Current installation status must be checked live: until NAS administrator access and the actual Tunnel/runtime secrets are configured, this repository provides a verified deployment implementation, not a running NAS service.
