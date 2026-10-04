# Local development

Run commands from the workspace directory containing sibling `website/` and `portal/` repositories. Both pin Bun 1.3.14 and Node.js 24.20.0 with mise. Bun manages dependencies; the Portal API runs on Node.js and website SSR runs on Bun.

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

## Updates, checks and shutdown

Install only when dependencies change, generate the Prisma client when needed, and apply committed migrations before starting an updated API. Use `bun run openapi` for API contract changes; do not edit generated contracts.

Run the smallest checks appropriate to a change. CI performs the complete required verification. Do not run the full suite on routine startup.

Stop application processes with Ctrl+C. Keep persistent data when stopping services:

```sh
cd portal
docker compose -p portal --env-file .env.local stop postgres mailpit
cd ../website
docker compose -p hsulab-website --env-file .env.local stop postgres rustfs
```

Production operations are documented separately in [CI/CD](CI-CD.md), [deployment](../DEPLOYMENT.md) and [Kubernetes](../deploy/k8s/README.md).
