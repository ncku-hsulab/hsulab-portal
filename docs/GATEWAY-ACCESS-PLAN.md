# Application gateway access

The user approved this design on 2026-10-08. Source implementation and the isolated Traefik/Portal/database integration checks are complete. The production apps-gateway remains disabled. Performance targets and physical-device acceptance below remain release gates for that separate service.

## Approved behavior

- Registered approved networks may be public or private IPv4/IPv6 CIDRs. The default policy still requires an explicitly approved destination network; enabling any-mode is a separate deployment decision. CIDRs must be canonical, and registration never bypasses target hard-denies or automatically creates/publishes routes. The UI calls this list 「可轉送網段」.

- Each application has a random, host-only `__Host-` session cookie. No domain-wide cookie or JWT permission snapshot is used.
- Permission changes should reach the gateway in approximately one second. Role additions must work without signing in again.
- Each route supports path-prefix and optional HTTP-method rules: public, SSO, or SSO/token access. Wildcards and regular expressions are not supported.
- Members create personal tokens for their allowed routes; administrators may create service tokens. Tokens may have no expiry. A personal token follows its owner's current account status and roles. A service token follows its bound routes.
- Only tokens have configurable rate limits. Browser SSO requests are not token-rate-limited. The UI reports last use and flags 90-day inactivity without automatically revoking a token.
- During a Portal outage, existing protected access continues for at most 300 seconds from the last signed state timestamp. After that it fails closed; public routes continue. Restarts and unsigned empty poll replies do not renew the timestamp. An agent that has never obtained a valid state denies protected access.

## Implementation

```text
Portal + PostgreSQL generation triggers
  → authenticated long polling → Ed25519-signed complete state
  → gateway-agent memory + private persisted signed state

Visitor → Traefik → local agent /check → application
```

Database triggers increment `GatewayAuthState.generation` in the same transaction as relevant session, account, role, token and route writes. This replaces the originally proposed event outbox. The agent follows one long poll, `/api/v1/gateway-agent/stream`, which carries the signed configuration, complete signed access snapshots and reachability probes; its query (`config`, `access`, `digest`) is also the agent's ack, written to `GatewayAgentReport` at most once a second. `/state` and `/config` (format 1) remain for one release for agents of the previous release. There is no event-gap recovery protocol or `GatewayEvent` table.

Since gateway v2 phase 0 (see [GATEWAY-ACCESS-V2-PLAN.md](GATEWAY-ACCESS-V2-PLAN.md)):

- Each snapshot is read in one REPEATABLE READ transaction with no clock filters, so every Portal replica builds identical content for a generation (`digest` = SHA-256 of the canonical body without `issuedAt`). Expired gateway sessions stay in it until the one-minute housekeeping job deletes them, which bumps the generation; the agent checks every expiry itself. Each replica builds a generation once and keeps the last eight.
- Configuration format 2 renders one Traefik router per route plus a `Host && PathPrefix(/_hsulab/)` router to the agent. Path rules, the on/off switch (503 maintenance page from the access check) and access modes are matched in the agent's memory, so they never rewrite Traefik's file. The agent rewrites the file only when the routing projection (host, ingress, upstream, client allowlist, token header) changes, coalescing changes within 250 ms; Traefik runs with `--providers.providersThrottleDuration=200ms`.
- A route this agent cannot serve (WAN disabled here, a locally blocked target, or any other route-level problem) is quarantined: it is not rendered, its check answers 503 `route_unavailable_here`, and the agent reports it in `routeErrors`. The rest of the version applies. Only a bad signature or schema, an older version, or invalid networks refuse a whole configuration.

The request path performs a local memory check and does not query Portal or PostgreSQL. The agent validates the host, route, normalized path, method, account, current roles, expiry, revocation and token limits. Public routes also run the local check so credential stripping is consistent. Ambiguous encoded slashes, backslashes, dot segments and repeated slashes fail closed.

Traefik overwrites trusted identity headers and strips gateway credentials before forwarding. Normal application cookies and unrelated application Bearer credentials are preserved. `authResponseHeaders` removes an incoming matching header when the authorization response omits it; the pinned Traefik integration check verifies this behavior.

The browser login flow is authorize → single-use code → agent callback → internal redeem → cookie. The agent installs the redeemed session before sending the cookie. A Portal session revocation invalidates its derived gateway sessions. State synchronization remains separate from the request path. Token use is reported in batches instead of one database write per request.

Additive migrations create `GatewaySession`, `AccessToken`, `AppRouteRule` and generation triggers. Tokens contain 32 random bytes with an `hsl_` prefix; only the SHA-256 hash is stored, and the secret is returned once at creation. MFA recovery accounts and restricted recovery sessions cannot obtain normal gateway access.

The existing nested settings UI provides route/rule editing, rule previews, personal tokens under `/security/tokens` and administrator token management under `/admin/tokens`.

## After a database restore

Agents never go back to an older access generation or configuration version, and they keep both on disk. A restored database is usually behind what they hold. Then they refuse every new state: protected paths answer 503 once the held copy is 300 seconds old, and configuration changes stop applying. Public paths keep working. To recover:

1. Before the restore, or from the agents' last reports, note the highest `accessGeneration` and `appliedVersion` in `GatewayAgentReport` (`hsulab-production`: `SELECT max("accessGeneration"), max("appliedVersion") FROM "GatewayAgentReport"`). Once the restore has replaced that table, read them from the agents instead: `/healthz` on port 8082 shows `g<generation>`; `last-good.json` in the agent state volume holds the version. When unsure, overestimate.
2. With the API's environment (`DATABASE_URL`, `GATEWAY_CONFIG_SIGNING_KEY`), run:

   ```sh
   node apps/api/src/scripts/gateway-restore.ts --access-above <generation> --config-above <version>
   ```

   This sets the generation past `<generation>`, and signs the restored latest configuration again under the version after `<version>`, unchanged. Neither counter is ever lowered. An audit event `gateway.restore_renumber` records the renumbering.

3. Within a second the agents accept both. Check that `/healthz` on port 8082 answers 200 and that the agents report the new version.

## Signed identity for upstream apps (approved 2026-11-29)

Allowed protected requests also carry `X-HsuLab-Identity`, an ES256 JWS signed by the agent (audience = route host, 60 s, cached per credential and route while ≥30 s remain), plus `x-auth-request-name`/`-groups`/`-picture`. Portal generates and rotates the P-256 keys and delivers the private key inside the signed access state, sealed with a key derived from `GATEWAY_AGENT_TOKEN`; the public keys are at `/.well-known/hsulab-gateway-keys.json`. Integration guide: [GATEWAY-IDENTITY.md](GATEWAY-IDENTITY.md) and the dashboard page `/docs/gateway`.

## Verified checks

Run with the project's pinned toolchain:

```sh
mise exec -- node --test apps/api/test/gateway-access.test.ts
DATABASE_URL=postgresql://portal:ci-only-password@127.0.0.1:55432/portal_gateway_test \
  mise exec -- node apps/api/test/apps-gateway.e2e.ts
```

The E2E command requires the isolated test database and Docker; it refuses production targets. CI provisions its own database and uses pinned Traefik 3.7.13. It covers real callback/cookie login, role removal/restoration, disabled accounts, revoked sessions, personal/service tokens, expiry, revocation, HTTP 429, credential isolation, path ambiguity, maintenance/allowlist publication, tamper rejection, Portal outage and agent restart. It also measures propagation through Traefik (p95 below one second for a published policy change, an access-state change and a routing change), checks Traefik's reload counter is unchanged by policy changes, that a burst of requests makes no Portal call, and that a WAN route on an agent without WAN is quarantined while the others keep working.

## Remaining acceptance and deployment

- Measure thousands of requests per second: protected versus public p99 overhead no more than 1 ms, zero request-path Portal calls, unchanged request-path DB query counts and no degradation of another application.
- Measure permission propagation against the approximately one-second target.
- Verify desktop/mobile route rules and both token pages, including the one-time token display.
- Before enabling production apps-gateway, deploy the API and agent from the same immutable release, verify signed-state bootstrap, then enable approved routes. Do not apply the initial Kubernetes manifest over existing workloads, credentials, Tunnel settings or persistent data.
- Preserve existing NAS accounts, folders, files and permissions. Gateway rollout does not provision or adopt NAS users.
