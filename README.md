# HsuLab Portal

HsuLab Portal provides passwordless accounts, single sign-on, an application directory and a private mailbox. Its React dashboard uses a same-origin Node.js/TypeScript API. PostgreSQL and Prisma own persistence; Zod/OpenAPI generates the dashboard contract.

Production: [protal.hsulab.net](https://protal.hsulab.net). Repository: `ncku-hsulab/hsulab-protal`.

## Development

Use Bun 1.3.14 and Node.js 24.20.0 from `mise.toml`, with the committed `bun.lock`. Follow [Local development](docs/LOCAL-DEVELOPMENT.md) for configuration and all startup commands.

```sh
mise trust
mise install
mise exec -- bun install --frozen-lockfile
docker compose -p portal --env-file .env.local up -d postgres mailpit
mise exec -- bun run db:generate
mise exec -- bun run db:deploy
mise exec -- bun run dev:api
```

In a second terminal:

```sh
cd apps/dashboard
mise exec -- bun run dev -- --port 5174 --strictPort
```

The API uses Node.js, including when invoked through a Bun script. Keep runtime secrets in ignored environment files, not dashboard `VITE_*` variables.

## Structure

| Path                     | Responsibility                                                        |
| ------------------------ | --------------------------------------------------------------------- |
| `apps/api/src/features/` | Authentication, accounts, applications, mailbox and authorization     |
| `apps/api/src/lib/`      | API configuration, database and shared infrastructure                 |
| `apps/api/openapi.json`  | Generated API description                                             |
| `apps/dashboard/`        | React/Vite dashboard and generated client types                       |
| `apps/mail-worker/`      | Authenticated outgoing Cloudflare mail service                        |
| `apps/inbound-mail/`     | Catch-all delivery, mailbox API and retention cron                    |
| `packages/mail-auth.ts`  | Signed service-request contract                                       |
| `prisma/`                | Schema and versioned migrations                                       |
| `deploy/k8s/`            | Active production deployment, backup and restore tooling              |
| `deploy/nas/`            | Retained legacy deployment tooling; not the active application origin |
| `devtools/`              | Shared development conventions and tools                              |

## Commands

| Command                                        | Purpose                                                     |
| ---------------------------------------------- | ----------------------------------------------------------- |
| `bun run check`                                | Dependency audit, formatting, lint, types and project tests |
| `bun run build`                                | Build the dashboard                                         |
| `bun run openapi`                              | Regenerate API and dashboard contracts                      |
| `bun run openapi:check`                        | Reject stale generated contracts                            |
| `bun run db:generate`                          | Generate the Prisma client                                  |
| `bun run db:deploy`                            | Apply committed migrations                                  |
| `bun run db:migrate -- --name NAME`            | Create a development migration                              |
| `bun run mail:dev`                             | Run the outgoing Worker locally                             |
| `bun run mail:deploy` / `bun run inbox:deploy` | Deploy Workers with authorized credentials                  |

Generated contracts are not edited by hand. Integration tests use isolated databases and private test buckets; routine startup does not require rerunning the full test suite.

## Identity and security

Application-specific OIDC and SAML configuration, protected secret viewing, rotation and revocation are described in [Application SSO](docs/APPLICATION-SSO.md).

- Email codes, Passkeys and linked GitHub/Discord identities provide passwordless sign-in. TOTP and recovery codes are additional authentication factors.
- Account creation does not verify an email or activate an account. Bootstrap operates on an empty user database by default; adding another administrator requires explicit `--add-admin`.
- Platform `admin` and `website:member/editor/admin` are separate grants. Application visibility, SSO access and application-internal permissions are separate decisions.
- OAuth linking requires an authenticated session and a sign-in within five minutes. Stable provider IDs are unique; email matches never merge accounts.
- Changing sign-in methods (Passkeys, authenticator, linked accounts) needs a verification within five minutes. The dashboard asks for it in place: one of the account's own Passkeys, or an email code to the account's address plus the authenticator when enrolled. Success renews only the current session's verification time (`/api/v1/me/reauth/*`); it never creates, extends or revives a session.
- Passkeys can be named by their owner. The provider shown comes from the AAGUID reported at registration (display only; unknown when not recognised).
- Sensitive writes enforce server-side session, role, origin/CSRF, object permissions, version conflicts and audit requirements. Frontend visibility is not authorization.
- OIDC grants are bound to central sessions. Refresh, token exchange and UserInfo recheck session and account status and application access. Refresh tokens currently do not rotate.
- SAML and ForwardAuth implementation must be accepted against real clients before claiming interoperability. Mailbox access always checks explicit owner or shared-mailbox ACL.

See [deployment](DEPLOYMENT.md), [CI/CD](docs/CI-CD.md), [mailbox](MAILBOX-PLAN.md), [TODO](TODO.md) and the full [requirements](REQUIREMENTS.md) for configuration, verified status and remaining work.
