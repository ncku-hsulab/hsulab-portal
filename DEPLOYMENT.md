# Production deployment

Website and Portal run in the `hsulab-production` namespace on the PVE Kubernetes host. NAS stores encrypted recovery copies and relays the fixed deployment command. Cloudflare Tunnel connects directly to Kubernetes Traefik sidecars.

| Resource               | Address                                                                        |
| ---------------------- | ------------------------------------------------------------------------------ |
| Website                | [hsulab.net](https://hsulab.net)                                               |
| Portal                 | [protal.hsulab.net](https://protal.hsulab.net)                                 |
| Portal account linking | [protal.hsulab.net/security/linked](https://protal.hsulab.net/security/linked) |
| Mailbox                | [protal.hsulab.net/mailbox](https://protal.hsulab.net/mailbox)                 |
| PVE                    | `10.70.1.10`                                                                   |
| Kubernetes host        | `10.70.50.1`                                                                   |
| Backup NAS             | `10.70.0.46`                                                                   |

See [CI/CD](docs/CI-CD.md) for release commands and workflow gates, and the [Kubernetes runbook](deploy/k8s/README.md) for persistence, backup, recovery and known infrastructure limits. Legacy NAS application containers remain stopped; retained data is not an active replica.

## Runtime secrets

Root-only `/opt/hsulab/secrets/runtime-secrets.json` is the recoverable Secret manifest. The live `web-runtime` and `portal-runtime` Secrets must match it. Update both, preserve the previous configuration, restart the affected deployment and verify readiness. Daily encrypted backups include this manifest.

Database, S3, session, OTP, MFA, OIDC, mailbox, mail and OAuth credentials are separate configuration domains. Never commit secret files, print manifests into logs, pass runtime secrets into images or place them in dashboard `VITE_*` settings. Private operator files are ignored by Git and Docker and restricted to their owner.

## GitHub and Discord OAuth

Both production providers were configured on 2026-10-05. The live providers endpoint returns `configured: true` for both; the login page displays both buttons. Account owners complete their own linking after a verified Portal sign-in.

| Provider | Application                                         | Callback                                                       | Requested access                                      |
| -------- | --------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| GitHub   | Organization-owned HsuLab Portal                    | `https://protal.hsulab.net/api/v1/auth/oauth/github/callback`  | Public identity; no repository or organization scopes |
| Discord  | HsuLab Portal, application ID `1556374263680860281` | `https://protal.hsulab.net/api/v1/auth/oauth/discord/callback` | `identify` only                                       |

Configure `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET` only in `portal-runtime` and the private recovery manifest. GitHub wildcard redirects and device flow are disabled; Discord is a confidential server-side client.

Transactions use a browser-bound state cookie, one-time expiring state and PKCE request parameters. Linking rechecks the exact user/session and five-minute recent-login requirement on callback. Unlinked third-party accounts cannot claim or create Portal accounts by email matching. Existing MFA rules still apply.

Use separate applications and secrets for local development. Provider configuration and an authorization start do not prove a completed account-owner sign-in or link.

## Outgoing mail

`hsulab-mail` exposes `https://hsulab-mail.hsulab000.workers.dev/send`. The sender is `noreply@hsulab.net`. Cloudflare Free delivery is limited to individually verified destinations on the Worker allowlist; Portal account email verification is a separate requirement. [Cloudflare pricing](https://developers.cloudflare.com/email-service/platform/pricing/).

Portal uses `MAIL_WORKER_URL` and its independent `MAIL_WORKER_TOKEN`, with `SMTP_URL` removed in production. Website notification delivery has its own service token; its durable notification worker remains incomplete.

Worker secrets `PORTAL_TOKEN` and `WEBSITE_TOKEN` authorize only their respective application. The Workers deployment token is not accepted as a send token. Local development retains Mailpit and simulated Worker credentials.

The handler validates authorization, bounded JSON, known templates, verified recipients and private caller identity before delivery. Secret-free health endpoints do not establish inbox receipt. Verify a real received message's SPF, DKIM, DMARC and From alignment before accepting deliverability.

No inbound SMTP port or public NAS origin is required. Applications communicate through outbound HTTPS.

## Incoming mail and mailbox

Cloudflare catch-all delivers to `hsulab-inbound-mail`, which saves through the authenticated Kubernetes storage API and retains the configured Gmail copy. Portal reads through its same-origin BFF and the Worker API; there is no mailbox synchronization job.

Personal owners and shared read/manage ACLs are explicit. Unknown addresses enter an administrator quarantine mailbox. Trash retains messages for 30 days; manual permanent deletion and the hourly cron share the same bounded cleanup path.

Configure Worker secrets, verification/signing keys and the storage token without exposing them to the browser. Follow [MAILBOX-PLAN.md](MAILBOX-PLAN.md) for exact access, MIME, deletion and recovery rules.

## Acceptance

A successful Actions deploy, live provider configuration and encrypted backup are deployment evidence. Real account-owner login/linking, received mail/attachment inspection and full recovery acceptance are separate checks. Outstanding product and infrastructure work is tracked in [TODO.md](TODO.md).
