# HsuLab Portal

HsuLab Portal is the lab's account system and front door: passwordless sign-in, single sign-on for lab
applications, the application directory and gateway, notifications, a private mailbox, and the dashboard pages for
HsuLab Connect. Every action a member can take is a `/api/v1` operation, so the web dashboard and the
[`hsulab` CLI](https://github.com/ncku-hsulab/hsulab-cli) share the same server-side validation, authorization,
audit and notifications.

Production: [portal.hsulab.net](https://portal.hsulab.net). Repository: `ncku-hsulab/hsulab-portal`.

The API is Node.js and TypeScript with PostgreSQL and Prisma; the dashboard is React and Vite on the shared
[`@ncku-hsulab/ui`](https://github.com/ncku-hsulab/hsulab-ui) components. The API contract is generated from Zod
schemas as OpenAPI, and the dashboard's types are generated from it.

## Features

### Accounts and sign-in

- Passkeys first; approval on another signed-in device (number matching plus a Passkey); email codes as the
  fallback; linked GitHub and Discord accounts; authenticator apps (TOTP) and recovery codes as additional factors.
- Each session records the factor that verified it. Passkey, an authenticator code, device approval, and GitHub or
  Discord from an account with two-factor turned on count as strong.
- High-risk actions need a strong verification within 10 minutes, asked for in place. Granting or removing
  administrators, resetting factors, and disabling or deleting accounts always need a strong factor. A step-up
  renews only the current session's verification time; it never creates or extends a session.
- Sessions are `__Host-` cookies stored as hashes and re-checked on every request, so revocation, disabling and
  role changes apply at once. State-changing cookie requests must come from the Portal origin; bearer requests never
  read cookies.
- The CLI signs in with OAuth (PKCE or the device grant); its sessions are listed with the member's other sign-ins
  and can be limited to HsuLab Connect.
- Account lifecycle: invitations, activation, disabling, and deletion that first shows everything it takes with it.
  Automation test accounts sign in with a key and can never be administrators.

### Roles and administration

- Platform roles, team roles and website roles (`website:member`, `editor`, `admin`) are separate grants. Seeing an
  application in the directory, single sign-on access and permissions inside an application are separate decisions.
- The admin console covers accounts, roles, applications, routes, provider sync, NAS accounts, announcements,
  alerts and the notification log. It runs on the same API as everything else.
- Administrators are a Portal role. HsuLab Connect and its machines learn it from Portal's signed directory
  snapshot.

### Applications and single sign-on

- Three kinds of application: bookmarks, single sign-on apps (OIDC or SAML) and self-hosted services published
  through the gateway, directly or through HsuLab Connect.
- OIDC uses the authorization code flow with PKCE by default; grants are bound to the central session and re-checked
  on refresh, token exchange and UserInfo. SAML applications get their own RSA-3072 signing key. Client secrets are
  shown only after a fresh verification and can be rotated or revoked. See [Application SSO](docs/APPLICATION-SSO.md).
- Applications have owners, categories, icons and extra links; members pin favorites in **我的應用**.

### Application gateway

- Routes on `*.apps.hsulab.net` (public), `*.int.hsulab.net` (lab network and VPN) and custom domains. Administrators
  publish a signed configuration; a gateway agent beside Traefik validates upstreams itself and decides each request
  from the access state Portal pushes, without calling Portal.
- Access modes: no sign-in, single sign-on (optionally limited to roles), and external people by email code or
  magic link through allowlists, patterns, invitations or approval.
- Per-route host-only cookies, path rules, personal and service access tokens, route history with revert, and
  sign-out of everyone on a route.
- Applications receive `X-HsuLab-Identity`, an ES256 JWS valid for 60 seconds and bound to the route's host, and
  verify it with Portal's published keys. See [Gateway identity](docs/GATEWAY-IDENTITY.md) and the
  [access design](docs/GATEWAY-ACCESS-V2-PLAN.md).

### HsuLab Connect

The dashboard's Connect pages (machines, shares, requests, SSH, the browser web terminal and device signing) talk to
the [Connect API](https://github.com/ncku-hsulab/hsulab-connect) with short-lived tokens. Portal never signs a
machine policy: a Passkey sign-in authorizes a non-extractable browser key for routine signatures, and high-risk
documents need a Passkey within 10 minutes. The bridge Connect uses to read the directory and send notifications is
described in [Connect bridge](docs/CONNECT-BRIDGE.md).

### Notifications

- One notification system for in-app, Web Push and email, with per-topic preferences. Push actions complete in
  place.
- Email is off by default. IT notices (alerts, background jobs, automation accounts, administrator security events)
  reach only administrators who turn on **IT／基礎設施人員**; it is off by default. Only critical alerts notify, and a
  resolved alert updates its notification instead of sending another.
- **通知紀錄** lists every notification of the last 30 days with each channel's result, for each member and, in the
  admin console, for everyone.
- Updates reach open pages over server-sent events backed by PostgreSQL `LISTEN`/`NOTIFY`
  ([Realtime](docs/REALTIME.md)).

### Provider sync, NAS and mail

- GitHub and Cloudflare inventory is read by background sync jobs into local snapshots, with per-provider budgets,
  `Retry-After` handling and targeted checks; pages never call provider APIs directly
  ([Provider inventory](docs/PROVIDER-INVENTORY.md)).
- NAS accounts are provisioned on Synology DSM through a dedicated connector; DSM signs in with Portal OIDC
  ([DSM integration](docs/NAS-DSM.md)).
- Outgoing mail goes through an authenticated Cloudflare Worker (`apps/mail-worker`); inbound mail, the mailbox API
  and retention run in another Worker (`apps/inbound-mail`). Mailbox access always checks the owner or the shared
  mailbox's ACL.

### Retention

Audit logs are kept 60 days; other history, notifications and the notification log 30 days. Only content grows
without bound.

## Repository layout

| Path                     | Contents                                                       |
| ------------------------ | -------------------------------------------------------------- |
| `apps/api/src/features/` | API features: auth, account, admin, app routes, gateway, Connect bridge, notifications, … |
| `apps/api/src/lib/`      | Configuration, database and shared infrastructure              |
| `apps/api/openapi.json`  | Generated API description                                      |
| `apps/dashboard/`        | React dashboard and its generated client types                 |
| `apps/mail-worker/`      | Outgoing mail Worker                                           |
| `apps/inbound-mail/`     | Inbound mail, mailbox API and retention Worker                 |
| `packages/`              | Code shared by the API, the dashboard and the Workers          |
| `prisma/`                | Schema and versioned migrations                                |
| `deploy/k8s/`            | Production manifests, release receiver, backup and restore     |
| `devtools/`              | Shared development rules for the HsuLab repositories           |

## Development

Bun and Node.js are pinned in `mise.toml`; dependencies use the committed `bun.lock`. The API runs on Node.js, also
when started through a Bun script. Follow [Local development](docs/LOCAL-DEVELOPMENT.md) for configuration and every
startup command.

```sh
mise trust && mise install
mise exec -- bun install --frozen-lockfile
docker compose -p portal --env-file .env.local up -d postgres mailpit
mise exec -- bun run db:generate && mise exec -- bun run db:deploy
mise exec -- bun run dev:api
# second terminal
cd apps/dashboard && mise exec -- bun run dev -- --port 5174 --strictPort
```

| Command                                        | Purpose                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| `mise run ci`                                  | Everything CI runs, on throwaway containers; run before every push |
| `bun run check`                                | Dependency audit, formatting, lint, types and unit tests         |
| `bun run build`                                | Build the dashboard                                              |
| `bun run openapi` / `bun run openapi:check`    | Regenerate the API and dashboard contracts / reject stale ones   |
| `bun run db:generate` / `bun run db:deploy`    | Generate the Prisma client / apply committed migrations          |
| `bun run db:migrate -- --name NAME`            | Create a development migration                                   |
| `bun run mail:dev`                             | Run the outgoing mail Worker locally                             |

Generated contracts are never edited by hand. Runtime secrets live in ignored environment files and Kubernetes
Secrets, never in dashboard `VITE_*` variables. When a member-facing operation changes, the CLI gets a command or a
documented exception in the same change.

## Release and deployment

GitHub Actions builds images, signs their digests and the release metadata with Sigstore keyless signing, and
publishes the metadata. In the lab's K3s cluster, Flux pulls the metadata and a local receiver verifies every image
signature, takes an encrypted backup, runs the migration and then updates the workloads. Actions holds no cluster,
NAS or SSH credential. See [CI/CD](docs/CI-CD.md) and the [Kubernetes runbook](deploy/k8s/README.md).

## Security

- The [HsuLab security whitepaper](https://github.com/ncku-hsulab/hsulab-connect/blob/main/docs/SECURITY-WHITEPAPER.en.md)
  ([繁體中文](https://github.com/ncku-hsulab/hsulab-connect/blob/main/docs/SECURITY-WHITEPAPER.md)) describes the
  threat model, sign-in and sessions, the gateway, data protection, release signing, infrastructure and the accepted
  risks.
- Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

Full scope and verified status: [REQUIREMENTS.md](REQUIREMENTS.md), [DEPLOYMENT.md](DEPLOYMENT.md) and
[TODO.md](TODO.md).
