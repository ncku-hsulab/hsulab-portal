# Local development

Run commands from the workspace directory containing sibling `website/` and `portal/` repositories. Portal pins Bun 1.4.4 and Node.js 24.20.0 with mise (the website repository pins its own Bun version). Bun manages dependencies; the Portal API runs on Node.js and website SSR runs on Bun.

## Initial setup

Install the pinned tools and frozen dependencies in each repository:

```sh
cd portal
mise trust
mise install
test -f .env.local || cp .env.example .env.local
# Set development-only credentials; preserve an existing .env.local.
mise exec -- bun install --frozen-lockfile
mise exec -- bun run db:generate

cd ../website
mise trust
mise install
test -f .env.local || cp .env.example .env.local
# Configure the independent website database, private S3 and Portal OIDC client.
mise exec -- bun install --frozen-lockfile
mise exec -- bun run db:generate
```

Do not overwrite existing environment files or reuse production credentials. Both files are ignored by Git. Use `localhost` consistently in browser origins, WebAuthn configuration and OIDC redirects.

## Data services

From the workspace root:

```sh
cd portal
docker compose -p portal --env-file .env.local up -d postgres mailpit
mise exec -- bun run db:deploy

cd ../website
docker compose -p hsulab-website --env-file .env.local up -d postgres rustfs
docker compose -p hsulab-website --env-file .env.local run --rm -T s3-init
mise exec -- bun run db:migrate
```

The databases are independent. Existing volumes and private buckets are retained. Portal's basic Compose file supplies PostgreSQL and Mailpit; mailbox and icon development additionally require a configured private S3 endpoint and credentials. Do not connect a local API to production storage.

## Application processes

Start each process in its own terminal. Do not start another instance on an occupied port.

```sh
# Website
cd website
mise exec -- bun run dev -- --port 5173 --strictPort
```

```sh
# Portal identity API
cd portal
mise exec -- bun run dev:api
```

```sh
# Portal dashboard
cd portal/apps/dashboard
mise exec -- bun run dev -- --port 5174 --strictPort
```

Changing API environment variables requires a full API restart; watch mode does not reload the environment file.

## Local URLs

| Service                           | URL                                                                                                       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Website                           | [localhost:5173/zh](http://localhost:5173/zh), [localhost:5173/en](http://localhost:5173/en)              |
| Publishing workspace              | [localhost:5173/workspace](http://localhost:5173/workspace)                                               |
| Portal                            | [localhost:5174](http://localhost:5174)                                                                   |
| Mailbox                           | [localhost:5174/mailbox](http://localhost:5174/mailbox)                                                   |
| Development email and login codes | [localhost:8025](http://localhost:8025)                                                                   |
| API health                        | [127.0.0.1:3001/health](http://127.0.0.1:3001/health)                                                     |
| OIDC discovery                    | [localhost:3002/.well-known/openid-configuration](http://localhost:3002/.well-known/openid-configuration) |
| Website private S3 API            | [127.0.0.1:59000](http://127.0.0.1:59000)                                                                 |
| Development S3 console            | [127.0.0.1:59001](http://127.0.0.1:59001)                                                                 |

OIDC is enabled only when all issuer, client, signing and storage configuration is present. Register the website callback exactly as `http://localhost:5173/auth/callback`, and link the approved member by verified issuer/subject.

## Administrator bootstrap

For a new empty Portal user database, supply the intended account:

```sh
cd portal
mise exec -- node --env-file=.env.local apps/api/src/scripts/bootstrap.ts \
  ADMIN_USERNAME ADMIN_EMAIL 'Administrator display name'
```

Adding another administrator requires `--add-admin`; granting the website administrator role additionally requires `--website-admin`. Bootstrap records an audit event but does not send mail or bypass account email verification. It does not merge or elevate an existing account.

## OAuth and mail

Use separate development OAuth applications and exact callbacks:

- `http://localhost:5174/api/v1/auth/oauth/github/callback`
- `http://localhost:5174/api/v1/auth/oauth/discord/callback`

Store `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` in Portal's private environment. OAuth linking requires a recent authenticated session. Do not reuse production callbacks or expose provider secrets to Vite.

Development email goes to Mailpit. Worker development uses separate dummy credentials and simulated delivery. Production Free delivery requires verified Cloudflare destinations; see [deployment](../DEPLOYMENT.md).

### Mailbox development

After the local database and private S3 are running, configure a mailbox for an existing active, verified development account:

```sh
cd portal
mise exec -- bun run inbox:setup OWNER_USERNAME
```

Setup creates a dedicated private `hsulab-portal-mail-local-do-not-delete` bucket, independent signing keys and a storage token. It saves a protected environment backup, updates the ignored `.env.local`, and writes ignored Worker secrets to `apps/inbound-mail/.dev.vars.local`. It preserves existing users and roles and does not import production messages. The account owns only its explicitly created `USERNAME.dev@hsulab.net` local mailbox; this address is not a Cloudflare routing rule.

In a separate terminal, run the same inbound Worker implementation locally:

```sh
cd portal
mise exec -- bun run inbox:dev
```

Restart `dev:api` after setup. The local API selects `MAILBOX_WORKER_CHANNEL=development` and uses `http://127.0.0.1:8788/development/mail/...`. Production requests use `/mail/...`; email delivery and scheduled cleanup always use production storage. Keep this Worker process running alongside the website, identity API and dashboard.

To reuse the deployed `hsulab-inbound-mail` Worker later, its reviewed update needs `DEVELOPMENT_STORAGE_ORIGIN`, `DEVELOPMENT_STORAGE_TOKEN` and `DEVELOPMENT_ASSERTION_PUBLIC_JWK`. The development origin must be a separate HTTPS origin exposing only the authenticated internal mailbox API. Use a protected Tunnel to the development API and its independent keys; then change the local `MAILBOX_WORKER_ORIGIN` to the existing Worker's HTTPS origin and restart the API. Until that update is explicitly deployed, keep the local Worker endpoint. Do not change production storage, catch-all rules or Gmail forwarding to enable development.

## Troubleshooting application and mailbox access

A successful page response or `/health` check confirms that the process is reachable. It does not verify the signed-in account's application access or mailbox configuration.

An empty application directory can be valid. Check the published application's `enabled`, `listed` and `directoryRoles` settings, then compare them with the account's central roles. Website SSO separately checks the application's access roles. Portal `admin` does not imply `website:admin`; assign the intended website role explicitly through account administration. Role changes require a new sign-in. Website workspace access also requires an approved member association using the verified OIDC issuer and subject.

`503 mail_unavailable` indicates that the mailbox service is unconfigured or its downstream service is unavailable. Configure `MAILBOX_WORKER_ORIGIN`, `MAILBOX_SIGNING_JWK`, `MAILBOX_VERIFY_JWK`, `MAILBOX_STORAGE_TOKEN` and `S3_MAIL_BUCKET` together, alongside private S3 credentials. Restart the API after editing its environment. Mailboxes and owner/read/manage grants must also be assigned explicitly; an empty mailbox list is different from a failed request.

The shared Worker's development channel validates an independent assertion key and storage token. Its storage API validates the development account and live session in its own database. Missing or overlapping keys, tokens or origins reject development requests; there is no production fallback. Keep development keys, storage and mailbox grants independent, and never expose the complete local management API through a development Tunnel.

## Updates, checks and shutdown

Install only when dependencies change, generate the Prisma client when needed, and apply committed migrations before starting an updated API. Use `bun run openapi` for API contract changes; do not edit generated contracts. It writes `apps/api/openapi.json` (every operation, for the dashboard's types) and `apps/api/openapi.public.json` (what `/api/openapi.json` serves, internal operations left out); hsulab-cli vendors its contract from the public file.

Run the smallest checks appropriate to a change. CI performs the complete required verification. Do not run the full suite on routine startup.

Stop application processes with Ctrl+C. Keep persistent data when stopping services:

```sh
cd portal
docker compose -p portal --env-file .env.local stop postgres mailpit
cd ../website
docker compose -p hsulab-website --env-file .env.local stop postgres rustfs
```

Production operations are documented separately in [CI/CD](CI-CD.md), [deployment](../DEPLOYMENT.md) and [Kubernetes](../deploy/k8s/README.md).
