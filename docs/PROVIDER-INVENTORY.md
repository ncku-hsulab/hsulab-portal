# Provider synchronization

Portal is the source of GitHub organization and administrator Team membership. Existing owner-verified GitHub bindings supply stable user IDs. Cloudflare remains a read-only zone/Tunnel/Worker inventory. The approved schedule is 15 minutes; provider sign-in secrets remain separate.

## Data flow

1. An administrator requests refresh or the configured schedule becomes due.
2. PostgreSQL serializes requests per provider and retains one active job per source.
3. A separate Node worker claims a two-minute lease and reconciles/reads provider APIs within a 90-second deadline.
4. Only a complete, validated observation replaces the saved snapshot. An expired lease cannot overwrite a newer result.
5. The dashboard reads PostgreSQL observations through authenticated admin APIs. It polls the local job overview while a job is active and the page is visible; it never calls provider APIs.

The worker processes one job at a time. Each reconciliation/collection is capped at 100 requests, 2 MiB per response and 5,000 projected rows. GitHub pages contain at most 100 items; member and Team reads must all succeed. Cloudflare zones and tunnels follow pagination, while the Workers scripts endpoint returns an unpaginated array. Failure retains the last complete snapshot. Temporary failures retry up to three attempts, including lease recovery. Rate-limit cooldown follows Retry-After or the provider reset time, bounded to 24 hours.

## Credentials and schedule

Dedicated credentials and the 15-minute production cadence were approved on 2026-10-08. No provider credential is shipped. Without credentials, the source displays its configuration state and refresh is rejected. `SYNC_INTERVAL_MINUTES=0` is manual-only; automatic refresh accepts intervals from 15 to 1,440 minutes.

| Variable | Purpose |
| --- | --- |
| `SYNC_GITHUB_ORG` | Approved target organization; defaults to `ncku-hsulab` |
| `SYNC_GITHUB_APP_ID` | Dedicated organization GitHub App ID |
| `SYNC_GITHUB_INSTALLATION_ID` | Installation on that organization |
| `SYNC_GITHUB_PRIVATE_KEY_PEM` | Private App signing key; literal or escaped PEM newlines |
| `SYNC_GITHUB_MEMBERSHIP_ENABLED` | Set `true` for Portal-to-GitHub reconciliation; default `false` |
| `SYNC_GITHUB_ADMIN_TEAM` | Approved administrator Team slug: `administrator` |
| `SYNC_CLOUDFLARE_ACCOUNT_ID` | Approved laboratory account |
| `SYNC_CLOUDFLARE_TOKEN` | Dedicated read-only inventory token; approved with no expiry |
| `SYNC_INTERVAL_MINUTES` | `0` until a schedule is approved |

Configure GitHub organization **Members: write**, without repository content permissions or webhook subscriptions. The server verifies the installation belongs to the configured organization and narrows installation tokens to Members write for reconciliation, or read for inventory-only mode. App signing keys have no scheduled expiry; installation tokens remain short-lived and are renewed per job. Social-login client secrets are not inventory credentials.

Cloudflare requires **Zone: Zone: Read**, **Account: Cloudflare Tunnel: Read** and **Account: Workers Scripts: Read**, scoped to the laboratory account and its zones. Do not reuse the mail Worker deployment token. Only resource metadata is projected; connector secrets, Worker bindings/code and account members are not read by the collector. A listed Worker is not evidence of healthy execution.

Store credentials in ignored local environment files or the Kubernetes `portal-inventory` Secret, never Git or build arguments. Only the inventory worker receives the GitHub App key and the Cloudflare token, together with `DATABASE_URL` and the other `SYNC_*` variables, and it refuses to start when an identifier comes without its secret. The API reads only the identifiers (App ID, installation ID, account ID): from them it shows a source as configured and queues refreshes, and it never reads the two secrets (2026-12-09). It does not receive OIDC, session, mail or S3 secrets. Changes to the configured source require an explicit operator review; existing snapshots are never silently reassigned to another organization/account.

## Grant ownership and revocation

Only active, email-verified accounts with owner-linked GitHub identities are eligible. Organization invitations use the stable ID and ordinary-member role. The owner accepts the invitation before Team grants begin. Portal `admin` maps to `administrator` Team membership; it never grants Owner or maintainer. Disabling an account, unlinking GitHub or removing the admin role removes only grants recorded as Portal-owned. Pre-existing organization/Team membership is never adopted.

Every mutation rechecks the current binding, user status, roles and job lease. The durable `GithubGrant` ledger and audit records retain the intent before the provider call and ownership only after successful acknowledgement. An interrupted addition is settled on the next run from GitHub's actual state (policy approved 2026-11-27): absent → the intent is cleared and re-applied normally; present as exactly what Portal creates (a `direct_member` invitation created no earlier than the recorded intent, allowing 5 minutes of clock skew, a plain org member, or a plain Team member) → `owned`; anything else (org admin/owner, another invitation role, an older invitation, a Team maintainer) → `review`, which is never changed by Portal and blocks writes for that identity only. A `review` grant clears itself once the external access disappears; an administrator may also delete the `GithubGrant` row (leave it unmanaged) or mark it `owned` after confirming Portal created it. Otherwise ownership is never claimed simply because access exists. Removals are idempotent. Manual Owner/maintainer promotions remain unchanged and appear in the review count. GitHub organization membership removal also removes its Team/repository access; this is applied only to members invited by Portal.

## Development

```sh
mise exec -- bun run db:generate
mise exec -- bun run db:deploy
mise exec -- bun run dev:api
mise exec -- bun run dev:inventory
```

The regular dashboard development server uses the existing versioned API proxy. Start the inventory worker separately. Local development data remains independent of production.

## Production release

Use the normal exact-commit CI and immutable release pipeline. The updated K8s receiver stops the Portal pod, including its worker, requires the NAS encrypted backup acknowledgement, applies the additive inventory migration, then updates the API/dashboard and inventory sidecar together. Install the reviewed receiver on the K3s VM before the first inventory release; retain the previous script for rollback. Do not apply the initial cluster manifest to an existing installation.

Inventory first ships in Portal v0.1.9. The receiver removes its sidecar for compatible v0.1.8-or-earlier image rollbacks. Never roll back data automatically; confirm schema compatibility first. Credentials and automatic scheduling remain independently gated from publishing the feature.

## API and acceptance

- `GET /api/v1/admin/sync`: configured-source state, latest complete observations and the latest 50 jobs.
- `GET /api/v1/admin/sync-jobs`: the same stored job list.
- `POST /api/v1/admin/sync/{provider}/refresh`: admin/session and same-origin protected enqueue; active requests deduplicate; cooldown returns 429.

OpenAPI and dashboard DTOs are generated from the API schemas. The isolated PostgreSQL check covers concurrent enqueue, cooldown, failed-snapshot preservation, lease ownership and unchanged account/identity records. Provider fixtures cover pagination, Team associations, account filtering and read-only requests. The outbound integration check also covers verified IDs, ordinary invitations, admin Team grants, preserved external members, managed-only revocation, lease loss and unknown write results. Live scheduled reconciliation requires separate production acceptance; passing fixtures is not evidence of provider connectivity.

Primary references: [GitHub members](https://docs.github.com/en/rest/orgs/members), [installation tokens](https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app), [Cloudflare zones](https://developers.cloudflare.com/api/resources/zones/methods/list/), [Tunnels](https://developers.cloudflare.com/api/resources/zero_trust/subresources/tunnels/subresources/cloudflared/methods/list/) and [Workers scripts](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/methods/list/).
