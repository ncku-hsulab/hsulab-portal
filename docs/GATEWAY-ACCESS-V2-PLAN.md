# Gateway access v2 plan

Status: approved direction (2026-11-29). Phases 0–1 shipped. Phases 2–3 implemented locally on portal main (2026-12-04, not deployed), including request access and invitations from Phase 4 and the A.7 directory API; webhooks, reminders, bulk import preview, owner digests and the disposable-domain list remain Phase 4. Guest pages and mail are bilingual (decided 2026-12-03). Decisions recorded in REQUIREMENTS.md; open questions in §15 and A.9 were answered:

- Reserved app paths stay under `/_hsulab/`.
- Unpublished drafts are published or reverted before the cutover migration.
- A guest's Portal session lets them into every app they are admitted to (sign-out ends all).
- Guest stay-signed-in cap: 30 days globally, app default 7 days.
- Access requests go to the route owner; admins only when there is no owner.
- A failed upstream probe warns but allows saving.
- App owners may create, rotate and revoke service tokens for their own routes (audited).
- `GET /apps/me/users` lists everyone who can currently open the app (not only linked people).

## Implementation plan

## 0. What I read and what constrains the design

**Current state on `main`:**
- **Two signed planes.**
  - The config plane is `GatewayConfigVersion`, Ed25519-signed (`gateway-config.ts`). The agent polls `/api/v1/gateway-agent/config` every `GATEWAY_POLL_SECONDS` (15 s, minimum 5). That interval alone rules out "~1 s".
  - The access plane is the `GatewayAuthState.generation` triggers, a long poll on `/state`, and a full signed snapshot from `buildAccessState` (`features/gateway/gateway.ts`).
  - `GenerationWatcher` polls the DB every 500 ms. Every waiting agent rebuilds and re-signs the full snapshot on its own. There is no per-generation cache.
- **Traefik rendering.** `renderTraefik` creates one router plus one forwardAuth middleware per path rule. Any change to a rule's mode or methods therefore rewrites the file and makes Traefik reload. Traefik's `providersThrottleDuration` defaults to 2 s and is not set in `deploy/k8s/shared-traefik.mjs:119` or `render.mjs:467`.
- **Whole-config refusal.** `acceptConfig` rejects an entire config when any one route is invalid, including `wan_ingress_not_configured`. Under auto-apply, one WAN route created while WAN is disabled would freeze every other change.
- **Snapshot is time-dependent.** `buildAccessState` filters on `expiresAt > now`, so two replicas can produce different snapshots under the same generation label. That blocks safe deltas until it is fixed.
- **Public routes.** `checkAccess` returns on `mode === "PUBLIC"` before it looks at any session, so a 免登入 route never receives identity.
- **Enumeration timing.** `auth/routes.ts /email/start` sends mail synchronously, but only when the account exists. That is a timing side channel; the guest flow must not copy it.
- **Reserved paths.** `/_hsulab/` is already reserved: `checkRouteInput` rejects rules under it, and `/_hsulab/auth/callback` has its own router.
- **Notifications** (`notify()`) go only to `User` recipients. External people need a separate mail path.

**In-flight branches:**
- **`gateway-identity`:**
  - Adds `IdentitySigner`, `identityClaims(subject)` with `IdentitySubject = session | token`, and `plainIdentityHeaders`.
  - Adds `identityKey` to the access state and new headers (`x-auth-request-name`, `-groups`, `-picture`, `x-hsulab-identity`).
  - Before merge, every new header must be in `IDENTITY_HEADERS` in `gateway-config.ts` so Traefik strips copies sent by visitors.
  - v2 extends `IdentitySubject` with `{kind:"guest"}` and adds a `kind` claim. **Recommendation: merge identity first and add `kind: "member"` to its claims before it ships**, so apps never see a claims format without `kind`.
- **`expose-followup`:**
  - `removals.ts` `publishRouteRemovals` publishes only deletions.
  - Under v2 every change compiles the full desired state, so `removals.ts` and `publishLeaseRemovals` are replaced by the compile step in Phase 1.
  - Its `removalPending` response field becomes the generic sync receipt.

**Kept unchanged** (approved 2026-10-08): the 300 s fail-closed bound on Portal outage for protected paths (`ACCESS_STATE_MAX_AGE_MS`), browser sessions are not rate-limited, tokens are.

---

## 1. Architecture

### 1.1 Split policy from routing
Traefik's file should change only when routing changes. Everything else is swapped in agent memory.

| Plane | Fields | Where it is applied | Cost of a change |
|---|---|---|---|
| **Routing** | host, ingress, upstream, `tokenHeader` (Traefik must list it in auth request/response headers), `sourceAllowlist` (Traefik `ipAllowList`), route existence | Traefik file | Atomic file write, then Traefik reload (throttle set to 200 ms) |
| **Policy** | `enabled`/maintenance, access mode, audiences, path rules, roles, guest settings | Agent memory | Pointer swap, about 1 ms |
| **Principals and credentials** | users, guests, sessions, tokens, identity key | Agent memory | Swap or delta apply |

**Consequences:**
- `renderTraefik` emits **one router per route**, plus one `Host(h) && PathPrefix(/_hsulab/)` router (priority 100000) pointing at `gateway-auth`.
- Path-rule matching moves into the agent. This also removes the risk of Traefik and the agent disagreeing about which path matched.
- A disabled route still goes through forwardAuth. `/check` returns the maintenance page with a 503, including `Application.maintenanceReason` and `maintenanceAlternativeUrl`.
- The agent computes `routingProjection(config)`: a canonical hash of the routing-plane fields only. It rewrites the Traefik file only when that hash changes, with a 250 ms trailing coalesce.

### 1.2 Modules and patterns (SOLID)

**Shared pure modules** (imported by both Portal and agent, as `gateway-access.ts` and `gateway-config.ts` are today):
- `access-policy.ts` (new):
  - `compileRules(route)` returns a matcher: rules sorted by prefix length, then method-specific before generic. It is built once per state.
  - `requirementFor(matcher, path, method)` returns `{requirement: PUBLIC|SIGN_IN|SIGN_IN_OR_TOKEN|TOKEN, audience: ANY|MEMBERS|EXTERNALS}`.
- An **Authenticator** chain (Strategy / Chain of Responsibility): `TokenAuthenticator`, `MemberSessionAuthenticator`, `GuestSessionAuthenticator`. Each turns a credential into a `Principal = {kind:"member", user} | {kind:"guest", guest} | {kind:"token", token, owner?}`.
- **Audience** policy objects: `MemberAudience` (enabled, roles or null for any account) and `ExternalAudience` (enabled). Both expose `admits(route, principal)`.
- `decide(route, requirement, principal)` returns a `Decision` (allow with principal, allow anonymously, redirect, 401, 403, 429, 503).
- `HeaderProjector` turns a decision into headers: plain headers plus the JWS from `IdentitySigner`.
- `checkAccess` becomes a thin pipeline: route lookup → path safety → requirement → authenticators → decide → project. Each step is unit-testable. Access preview (§9) calls the same `decide()`.

**Portal (Hexagonal: ports and adapters):**
- `RouteChangeService` (Command pattern) handles `create | patch | revert | delete | leaseExpire`:
  - validate,
  - write the route and an `AppRouteRevision` row (Memento),
  - run `ConfigCompiler.compileInTx(tx)`,
  - return a `ChangeReceipt {revision, configVersion, generation}`.
- `ConfigCompiler` replaces `desiredConfig`, `nextConfig`, `gatewayChanges`, `othersPending` and `publishRouteRemovals`.
- `GatewayStateBuilder` produces a deterministic snapshot per generation, cached in memory, and a `DeltaEncoder`.
- `ExternalAdmission` uses the Specification pattern: an ordered evaluation of grants and patterns.
- Ports:
  - `GuestMailPort` (code, notice, decision, invite, reminder) over `createMailTransport`.
  - `OwnerNotifyPort` over the existing `notify()` and catalog topics.
  - `Clock`, `Random`, and `RateLimitPort` (an in-memory limiter for per-IP limits, DB counts for per-email, per-app and global limits).
- `GuestMailQueue`: a bounded in-process queue. HTTP replies before the mail is sent, which keeps response time constant (enumeration resistance) and needs no table.

**Agent:**
- `StateStore`: holds immutable `GatewayConfig` and `AccessIndex` references. Swaps are atomic because JS is single-threaded and each delta is applied synchronously.
- `TraefikWriter` adapter, `PortalStream` adapter, `SyncReporter`.
- `ReservedPaths` handler for `/_hsulab/*`.

---

## 2. Domain model (Prisma)

One additive migration. Two enum renames are safe on Postgres 10+.

```prisma
enum AppRouteAccessMode { PUBLIC  SIGN_IN }
// Rename existing values: SSO → SIGN_IN, SSO_OR_TOKEN → SIGN_IN_OR_TOKEN (ALTER TYPE … RENAME VALUE)
enum AppRouteRuleMode { PUBLIC  SIGN_IN  SIGN_IN_OR_TOKEN  TOKEN }
enum RuleAudience { ANY  MEMBERS  EXTERNALS }
enum RouteChangeSource { WEB  CLI  LEASE  REVERT  SYSTEM  MIGRATION }

model AppRoute {            // additions
  accessMode       AppRouteAccessMode @default(SIGN_IN)
  membersEnabled   Boolean @default(true)   // member roles stay on Application.roles / anyAccount
  externalsEnabled Boolean @default(false)
  externalPolicy   ExternalAccessPolicy?
  revisions        AppRouteRevision[]
  // `access` is kept and derived for one release (rollback safety), then dropped.
  // `ingress` DB default stays INTERNAL; the API defaults new routes to WAN.
}
model AppRouteRule {        // additions
  audience RuleAudience @default(ANY)
}

model AppRouteRevision {    // per-route history; Memento for revert/undo
  routeId   String @db.Uuid
  route     AppRoute @relation(fields:[routeId], references:[id], onDelete: Cascade)
  revision  Int
  data      Json              // RouteSnapshot v1: route fields + rules + access + guest policy + patterns (no guests)
  changed   String[]          // field keys, for the list view
  source    RouteChangeSource
  actorId   String? @db.Uuid
  createdAt DateTime @default(now())
  @@id([routeId, revision])
  @@index([createdAt])
}

enum ExternalNameMode { OFF  OPTIONAL  REQUIRED }
model ExternalAccessPolicy {
  routeId               String @id @db.Uuid
  route                 AppRoute @relation(fields:[routeId], references:[id], onDelete: Cascade)
  requestAccess         Boolean @default(false)
  maxSessionSeconds     Int @default(604800)   // ≤ GATEWAY_GUEST_MAX_SESSION_DAYS
  defaultSessionSeconds Int @default(86400)
  nameMode              ExternalNameMode @default(OPTIONAL)
  welcomeText           String? @db.VarChar(500)
  contactEmail          String? @db.VarChar(254)
  defaultGrantDays      Int?                   // default expiry for invites and approvals
  patterns              ExternalEmailPattern[]
  updatedAt             DateTime @updatedAt
}
enum PatternEffect { ALLOW  DENY }
model ExternalEmailPattern {
  id String @id @default(uuid()) @db.Uuid
  routeId String @db.Uuid
  policy ExternalAccessPolicy @relation(fields:[routeId], references:[routeId], onDelete: Cascade)
  effect PatternEffect
  pattern String @db.VarChar(254)   // normalized: lowercase, punycode domain
  note String? @db.VarChar(120)
  createdById String? @db.Uuid
  createdAt DateTime @default(now())
  @@unique([routeId, effect, pattern])
}

/// Not an account: a verified email (plus optional self-entered name). No password, no dashboard.
model ExternalPerson {
  id String @id @default(uuid()) @db.Uuid
  email String @unique @db.VarChar(254)
  displayName String? @db.VarChar(80)
  lastSeenAt DateTime?
  createdAt DateTime @default(now())
  grants ExternalGrant[]  sessions ExternalSession[]
  portalSessions ExternalPortalSession[]  requests ExternalAccessRequest[]
}
enum GrantSource { LIST  PATTERN  REQUEST  INVITE }
enum GrantStatus { ACTIVE  REVOKED }
model ExternalGrant {            // the guest list; REVOKED rows are deliberate per-person deny tombstones
  id String @id @default(uuid()) @db.Uuid
  routeId String @db.Uuid
  route AppRoute @relation(fields:[routeId], references:[id], onDelete: Cascade)
  email String @db.VarChar(254)
  personId String? @db.Uuid       // set at first sign-in
  person ExternalPerson? @relation(fields:[personId], references:[id], onDelete: SetNull)
  source GrantSource
  status GrantStatus @default(ACTIVE)
  expiresAt DateTime?
  note String? @db.VarChar(500)   // also holds the approved request's message
  createdById String? @db.Uuid
  revokedById String? @db.Uuid
  revokedAt DateTime?
  lastSignInAt DateTime?
  reminderSentAt DateTime?
  createdAt DateTime @default(now())
  sessions ExternalSession[]
  @@unique([routeId, email])
  @@index([expiresAt])
  @@index([personId])
}
enum RequestStatus { PENDING  DECLINED }   // approval deletes the row and creates a grant
model ExternalAccessRequest {
  id String @id @default(uuid()) @db.Uuid
  routeId String @db.Uuid
  route AppRoute @relation(fields:[routeId], references:[id], onDelete: Cascade)
  personId String @db.Uuid
  person ExternalPerson @relation(fields:[personId], references:[id], onDelete: Cascade)
  message String? @db.VarChar(500)
  status RequestStatus @default(PENDING)
  expiresAt DateTime              // PENDING: 14 d; DECLINED: cooldown end (7 d)
  decidedById String? @db.Uuid
  decidedAt DateTime?
  createdAt DateTime @default(now())
  @@unique([routeId, personId])
  @@index([expiresAt])
}
model ExternalSignInFlow {        // one per "寄送"; also the per-email/app quota ledger
  id String @id @default(uuid()) @db.Uuid
  routeId String @db.Uuid
  email String @db.VarChar(254)
  codeHash String                 // HMAC(OTP_SECRET, id, code), like EmailChallenge
  linkHash String @unique         // sha256(link token)
  browserHash String              // sha256(__Host-hsulab_gflow cookie)
  stateHash String                // gateway state from the agent's authorize redirect
  returnUrl String
  attempts Int @default(0)
  expiresAt DateTime              // 10 min
  consumedAt DateTime?
  createdAt DateTime @default(now())
  @@index([email, createdAt])
  @@index([routeId, createdAt])
  @@index([createdAt])
}
model ExternalPortalSession {     // guest cookie on the Portal origin; never accepted by authenticateRequest
  id String @id @default(uuid()) @db.Uuid
  tokenHash String @unique
  personId String @db.Uuid
  person ExternalPerson @relation(fields:[personId], references:[id], onDelete: Cascade)
  persistent Boolean               // false = browser-session cookie
  expiresAt DateTime
  revokedAt DateTime?
  userAgent String?  ipAddress String?
  createdAt DateTime @default(now())
  appSessions ExternalSession[]
}
model ExternalSession {           // per app host, like GatewaySession
  id String @id @default(uuid()) @db.Uuid
  tokenHash String @unique
  personId String @db.Uuid
  person ExternalPerson @relation(fields:[personId], references:[id], onDelete: Cascade)
  routeId String @db.Uuid
  route AppRoute @relation(fields:[routeId], references:[id], onDelete: Cascade)
  grantId String @db.Uuid
  grant ExternalGrant @relation(fields:[grantId], references:[id], onDelete: Cascade)
  portalSessionId String @db.Uuid
  portalSession ExternalPortalSession @relation(fields:[portalSessionId], references:[id], onDelete: Cascade)
  expiresAt DateTime              // min(chosen, policy max, grant expiry, portal session)
  lastSeenAt DateTime?
  createdAt DateTime @default(now())
  @@index([expiresAt])
  @@index([routeId])
}
// GatewayCode: userId becomes nullable; add personId?, portalGuestSessionId?, grantId?, stayPersistent?;
// CHECK ((userId IS NOT NULL) <> (personId IS NOT NULL)).
```

**Triggers.** Reuse `gateway_auth_bump()` for statement-level triggers on:
- `ExternalSession` (all changes),
- `ExternalPerson` (`UPDATE OF email, displayName`),
- `ExternalGrant` (`UPDATE OF status, expiresAt` and DELETE),
- `ExternalPortalSession` (`UPDATE OF revokedAt` and DELETE),
- `AppRoute` (extend the `UPDATE OF` list with `accessMode, membersEnabled, externalsEnabled`).

The config plane does not use triggers. 2026-12-07: a change commits with a `GatewayConfigChange` row and no global lock; right after the commit, whoever takes the `gateway_config` advisory lock (try-lock; the others wait and re-check) compiles once for every change committed so far and stamps each with the version that contains it, so the change's answer still names its version (`config-changes.ts`). A burst signs a few versions instead of one per change; the 30-second lease job sweeps what is left. The touched routes are still checked before the commit (422 as before).

`ProxyRouteDraft` (legacy, flagged in REQUIREMENTS §8) can be dropped in the same migration.

---

## 3. Auto-apply: replacing publish

### 3.1 Write path (all inside one transaction)
1. `RouteChangeService` checks permissions (`requireAppAccess`), then runs `checkRouteInput` (extended: audiences, rule audience, pattern grammar).
2. Concurrency, using `expectedRevision`:
   - If it matches, apply the patch.
   - If it is stale, take a **field-level merge**: load `AppRouteRevision`s after `expectedRevision`. If none of their `changed` fields overlap the patch, apply the patch on top. Otherwise return 409 `route_revision_conflict {conflictingFields, by:{name}, at}`.
3. Insert `AppRouteRevision(revision+1, data, changed, source, actor)`.
4. `ConfigCompiler.compileInTx(tx)`:
   - Take `SELECT pg_advisory_xact_lock(hashtext('gateway_config'))`. This serializes compiles across replicas; read-committed after the lock sees every earlier commit.
   - Build the desired config from the DB and run `configProblems`.
   - If there is a problem, the whole transaction rolls back with 422 `gateway_config_invalid {problem, routeId}`. Validation therefore happens at save time.
   - Compare the canonical body (without `version` and `issuedAt`) with the latest version. If they differ, insert a `GatewayConfigVersion(version+1)` with its signature.
5. Audit `app_route.update {revision, changed}`.
6. Return `{route, receipt:{revision, configVersion, generation}}`.

**Why no debounce.** Each save is an explicit user action. The agent's long poll always returns only the latest version, so rapid toggles coalesce there, and the Traefik write has its own 250 ms trailing coalesce. Retention moves from `KEPT_GATEWAY_VERSIONS = 20` to 200 versions or 7 days, whichever keeps more. Only the newest version is needed for anti-rollback.

**What goes away:**
- `POST /app-routes/publish` becomes a deprecated 200 no-op that returns the current version, so older CLIs keep working.
- From the overview response: `changes`, `othersPending`, `published`, `upstreamPolicyChanged`.
- From `store.ts`: `gatewayChanges`, `othersPending`, `pendingChangeOwners`, `globalGatewayChanged`.
- `leases.ts publishLeaseRemovals` and `removals.ts`. `deleteExpiredLeases` calls `RouteChangeService.delete(source=LEASE)`.
- Global settings (networks, upstream policy) also compile immediately. Network deletion stays blocked while routes use the network.

### 3.2 Undo and history
- **「復原」 (10 s).** The client keeps the receipt. The button calls `POST /app-routes/{id}/revert {toRevision: receipt.revision-1, expectedRevision: receipt.revision}`.
  - A revert is a new change (source `REVERT`) and is validated again against current networks and blocks.
  - If someone else has edited since, the API returns 409 and the toast says 「已有其他變更，請到變更紀錄復原」.
  - Undoing a create means deleting the route. Deletion itself keeps its existing hold-to-confirm and has no undo.
- **Change history.** Up to 50 revisions per route, kept at most 180 days, deleted with the route (the audit log keeps the deletion). Each row offers 「還原成這個版本」, which runs revert to that revision.

### 3.3 Pre-confirm for widening changes
The 10 s undo comes after the fact, so changes that widen exposure need a confirm dialog before saving. These are:
- switching to 免登入,
- INTERNAL to WAN,
- removing role restrictions,
- removing the source allowlist,
- adding an ALLOW pattern,
- changing the hostname (the old URL stops working immediately).

Narrowing changes apply silently. The existing `confirmPublic` in `section-view.tsx` generalizes into `widening(before, after): Reason[]`, a pure function that is unit-tested.

### 3.4 Changing the upstream
- The client runs a preflight with the existing probe API (`/api/v1/admin/app-routes/probe`) before saving.
- On failure it shows 「目的服務沒有回應（TCP 逾時）· 仍要儲存？」.
- The server does not block the save. CLI `expose` registers the route before the service may be listening.

### 3.5 Partial failures and sync status
- **Per-route quarantine instead of whole-config refusal.** The agent's `acceptConfig` still refuses on a bad signature, schema, or an older version. Per-route local problems drop only that route from rendering; `/check` answers 503 `route_unavailable_here`. Local problems are:
  - `targetProblem` against interface or ingress blocks,
  - WAN disabled (`GATEWAY_WAN_ENABLED=false`).
- **Reports.** The agent reports `routeErrors: [{routeId, code}]`.
- **Acks.** These ride on the long poll: `?config=<applied>&access=<gen>&digest=<d>`. Portal upserts `GatewayAgentReport` (add columns `accessGeneration` and `routeErrors Json`) at most once per second per agent. Heartbeat and cert checks stay on a 30 s tick.
- **Per-route status** (replaces `gateway-status.ts`):
  - **已生效**: every agent that reported in the last 2 minutes has acked a version at or above the receipt.
  - **同步中…**: the ack is less than 5 s old.
  - **閘道尚未同步**: an online agent has lagged more than 5 s. Show the agent name and its last error.
  - **閘道離線**: no agent is online.
  - **這個閘道無法提供此路由**: a `routeError` such as `wan_disabled`.
- **Delivery to the UI.** `GET /api/v1/admin/app-routes/sync?since=…` is a cheap long poll over the report table. SSE is optional.
- **WAN default.** New routes default to WAN (API, UI and CLI already use `--ingress wan`). If `wanConfigured` is false, the UI shows 「WAN 入口尚未啟用，路由會在啟用後生效」 and the route is quarantined, not refused.

### 3.6 Propagation budget (target p95 ≤ 1 s)

| Step | Time |
|---|---|
| Commit | 0 |
| `GenerationWatcher` poll (lowered from 500 ms to 200 ms) | ≤ 200 ms |
| Snapshot or delta build (cached per generation) | ≤ 50 ms |
| Long-poll response | ≤ 20 ms |
| Agent verify and swap | ≤ 10 ms |
| **Policy changes end here** | **≈ 0.3 s** |
| Routing changes only: 250 ms coalesce + Traefik `--providers.providersThrottleDuration=200ms` + reload | +0.5 s, total ≈ 0.8 s |

Postgres `LISTEN/NOTIFY` (`pg_notify` in `gateway_auth_bump`) is an optional upgrade if measurements miss the target.

---

## 4. Portal → agent state stream

### 4.1 Endpoint
`GET /api/v1/gateway-agent/stream?config=<v>&access=<g>&digest=<hex>&probe=<cursor>`
- Waits up to 25 s.
- Replies `200 {config?: SignedConfig, access?: SignedSnapshot | SignedDelta, probes?}`, or 204.
- `/state` and `/config` stay for one release so rolling updates work. The agent prefers `/stream`.

### 4.2 Deterministic snapshots
`buildAccessState` reads the generation and the data in **one REPEATABLE READ transaction** and **drops the `now` filters**. Expired rows are removed by housekeeping, which bumps the generation, and the agent checks expiry itself. The snapshot for generation G is then the same on every replica. `digest = sha256(canonical body)`.

### 4.3 Access state format 2 (signed, canonical)
```text
{ format:2, generation, issuedAt,
  users:   [{id, username, email, roles, name?, picture?}],
  guests:  [{id, email, name?}],
  routes:  [{id, memberRoles: string[] | null}],        // null = any account
  sessions:[[hash, routeId, "u"|"g", principalId, expSec]],   // tuples
  tokens:  [...unchanged],
  identityKey? }                                      // from gateway-identity
```

### 4.4 Config format 2 (routes)
```text
{id, host, ingress, enabled, upstream, sourceAllowlist, tokenHeader,
 access:{mode, members, externals},
 rules:[{id, prefix, methods, requirement, audience}]}
```
The agent accepts formats 1 and 2. `defaultMode` is removed.

### 4.5 Deltas
- `{format:2, from, fromDigest, to, toDigest, issuedAt, ops:{users|guests|routes|tokens|sessions: {put:[…], del:[keys]}}}`, signed.
- Each replica keeps an LRU of recent snapshots, about 8 generations, and diffs them in memory. **No outbox table.**
- The agent applies a delta only if its generation is `from` and its digest is `fromDigest`; otherwise it asks for a full snapshot.
- Empty deltas every 120 s renew freshness. They replace the `after=-1` full re-fetch in `follow()`.
- On disk the agent keeps the last snapshot plus its signed delta chain and replays it at boot. It compacts every 100 deltas or 60 s.

### 4.6 Sizes
| Content | Size |
|---|---|
| Users | ~200 B each |
| Session tuple | ~110 B |
| Guest | ~90 B |
| Typical lab: 100 users, 3k sessions, 500 guests | ≈ 400 KB raw, ≈ 200 KB gzip (hashes do not compress) |
| Stress: 100k sessions | ≈ 11 MB full snapshot, sent only at boot or resync |
| Steady-state delta | < 1 KB per change |

Responses are gzipped with Hono `compress`. The signature covers the uncompressed canonical body.

### 4.7 Memory bounds
- About 300 B per session in V8, so 100k sessions ≈ 30 MB.
- Portal caps active `ExternalSession`s at 5 per person per route, evicting the oldest at redeem.
- An agent metric `gateway_sessions` alerts above 200k.
- Logout tombstones are bounded by session expiry. Existing limiter maps are bounded, and the identity cache is bounded at 20k.

---

## 5. Request flows

### 5.1 `/check` v2 (all modes; memory only)
1. Look up the route by id and match the host. Reject ambiguous paths (existing regex).
2. If `!enabled`, return the 503 maintenance page (with app reason and alternative link).
3. `{requirement, audience} = matcher(path, method)`.
4. Authenticators, in order:
   - Token: only if the requirement allows tokens and the value starts with `hsl_`.
   - Member session cookie.
   - Guest session cookie.

   A session must match the route, be unexpired and be in the index.
5. Decide:
   - **PUBLIC:** allow. Attach identity only if the principal is valid and `audience.admits`, and the index is fresh. Otherwise forward no identity headers and strip the visitor's copies.
   - **SIGN_IN:** allow only a principal of an enabled audience that matches the rule's audience and, for members, the roles.
   - **TOKEN / SIGN_IN_OR_TOKEN:** as today.
6. Not allowed:
   - HTML GET: 302 to Portal `/api/v1/gateway/authorize` (existing state cookie).
   - Otherwise 401 JSON with `X-HsuLab-Login: /_hsulab/login`, or 403 when signed in but not admitted.
7. Project headers:
   - **Member:** `x-auth-request-{user, email, preferred-username, name, groups}`, `x-auth-request-kind: member`.
   - **Guest:** `x-auth-request-user: external:<uuid>`, `-email`, `-name` (if set), `-kind: external`. No `preferred-username`, no groups.
   - **Both:** `x-hsulab-identity` JWS.
   - All of these are added to `IDENTITY_HEADERS` so Traefik strips them.

**Guest identity claims (decision):**
```text
{ kind:"external", sub:"external:<personId>", email, email_verified:true, name?, aud, iss, iat, exp, jti }
```
- No `roles` or `preferred_username`.
- The namespaced `sub` cannot collide with member UUIDs, and an app that ignores `kind` still cannot mistake a guest for a member who has roles.
- `name` is entered by the guest, and `docs/GATEWAY-IDENTITY.md` will say it is not verified.

### 5.2 Member sign-in (SSO only)
Same as today: agent 302 → authorize → `/login` → authorize → code → `/_hsulab/auth/callback` → redeem → cookie.

### 5.3 Both audiences enabled
`authorize` checks in this order:
1. A Portal member session admitted to the route: continue silently.
2. Otherwise a guest Portal session with a valid grant, or a match on an ALLOW pattern: continue silently.
3. Otherwise 303 to the dashboard page `/gateway/sign-in?f=<flowToken>`.

`flowToken` = base64url `{route, returnTo, stateHash, optional, exp: 10 min}` with an HMAC under a key derived by HKDF from `OIDC_STORAGE_KEY`. It is stateless and holds no secrets.

### 5.4 External sign-in
1. `POST /api/v1/gateway/sign-in/external/start {f, email}`.
   - Same-origin check. Rate limits (§8).
   - Normalize the email.
   - Set `__Host-hsulab_gflow` (random, 15 min).
   - Insert an `ExternalSignInFlow`.
   - Enqueue mail on `GuestMailQueue`:
     - code + link if the email could be admitted (grant or pattern) **or** `requestAccess` is on,
     - otherwise the "you can't use this app yet" notice.
   - **Always reply 200 `{ok}` with the same body**, regardless of outcome.
2. Code path: `POST …/external/verify {f, code, stay}`.
   - Requires the `gflow` cookie hash to match. At most 5 attempts.
   - On success it is consumed, which also invalidates the link.
3. Link path:
   - `GET /g/l/<token>` (dashboard page, `Referrer-Policy: no-referrer`) shows a confirm page. **The GET changes nothing.**
   - `POST …/external/link {token, stay}` requires the `gflow` cookie to match `browserHash`.
   - In another browser the page says to use the original browser or the code. **It never approves across devices**, which blocks phishing someone into a login.
4. After verification, in one transaction:
   - Upsert `ExternalPerson`.
   - **If the email belongs to a non-disabled `User`, reject:** 「請改用 HsuLab 成員登入」. This check runs only after ownership is proven, so it leaks nothing.
   - Run `ExternalAdmission`:
     1. REVOKED grant → deny.
     2. ACTIVE, unexpired grant → allow.
     3. DENY pattern → not admitted.
     4. ALLOW pattern → create a `PATTERN` grant and allow.
     5. Otherwise, if `requestAccess` → the request screen; else → denied screen.
   - Create an `ExternalPortalSession` (chosen duration, bounded by the policy max and the global cap) and set `__Host-hsulab_guest`.
   - If `nameMode` requires it and no name is set, show the name screen.
   - Create a `GatewayCode(personId, grantId, portalGuestSessionId)` and 303 to `/_hsulab/auth/callback`.
5. Agent redeem returns `principal: {kind:"guest", guest}`. Portal creates the `ExternalSession` and the agent installs it locally (existing `local` map). Other agents learn about it within about 1 s. A miss in that window costs only a silent re-authorize, because the guest Portal session exists.

### 5.5 Request access, approve, decline
- `POST …/external/request {f, message}` requires a verified guest Portal session. At most one PENDING per person and route; the 7-day cooldown after a decline is checked.
- Owner notification uses topic `apps.guest_access_requested` (recipients: app owner, or admins when there is no owner) with push or inbox actions approve and decline (existing `act.ts` one-time tokens).
- Approve: create a `REQUEST` grant (expiry = `defaultGrantDays` or the value chosen), delete the request, and email the person the app URL.
- Decline: set the row to DECLINED with the cooldown expiry and email a neutral 「申請未通過」.

### 5.6 Reserved paths (served by the agent, no Portal call except where noted)
- **`GET /_hsulab/login?return=/path[&prompt=none]`**
  - `return` must be relative, start with `/`, not `//`, contain no `\` or control characters, and be at most 2048 characters. Otherwise use `/`.
  - Sets the state cookie and 302s to authorize with `optional=1`.
  - `prompt=none` is silent SSO: if Portal has an admitted session, the visitor comes back signed in; otherwise they come back to `return?hsulab_login=none`.
  - Returns 404 if no audience is enabled.
- **`POST /_hsulab/logout`**
  - Requires `Sec-Fetch-Site: same-origin` or a matching Origin. `GET` shows a tiny confirm form.
  - Removes the session from memory immediately and adds a local tombstone.
  - Queues `POST /gateway-agent/sessions/revoke {hashes}` with retry. This is a Portal call, but not on the request path.
  - Clears the cookie and 303s to `return`.
- **`GET /_hsulab/me`** returns `{signedIn, kind, sub, email, name?, roles?, expiresAt}` or `{signedIn:false, login:"/_hsulab/login"}`. Headers: `Cache-Control: no-store`, `Vary: Cookie`, no CORS headers.
- **`/_hsulab/auth/callback`**: as today.

### 5.7 Opening the Portal as a guest
- `authenticateRequest` (`http/context.ts`) ignores `__Host-hsulab_guest`. This needs a regression test, not a code change.
- The dashboard's unauthenticated shell calls `GET /api/v1/guest/me`. If a guest session exists it renders `/guest`: who you are, the apps you can open, the session expiry, 登出, and 改用 HsuLab 帳號登入.
- The OIDC interaction pages in `idp/oidc.ts` treat a guest as signed out. Guests never get OIDC or SAML artifacts.

---

## 6. UX: screens and copy (zh-Hant; external screens and emails also in English)

### 6.1 應用路由 › {路由} (extends `route-view.tsx` and `DrillList`)
- **Status chips:** 入口 · 已生效／同步中／閘道尚未同步 · 存取方式 · 限來源 IP · 租約.
- **Sections:** 網址 · 入口方式 (預設「公開網路（WAN）」) · 目的服務 (with 連線測試)
- **誰可以開啟 ▸**
  - 存取方式: ○ 免登入 ○ 需要登入
    - 需要登入: 「可以登入的人」 ☑ HsuLab 成員（單一登入）▸ ☐ 外部人員 ▸
    - 免登入: 「選擇性登入」 「應用可以提供登入按鈕；已登入的人會帶身分進入。」 with the same two toggles
  - **HsuLab 成員 ▸:** ○ 所有成員 ○ 指定角色 [角色]
  - **外部人員 ▸**
    - 可以登入的信箱 ▸: 允許／排除規則, with presets 「成大 *@ncku.edu.tw」「台灣學術網路 *@*.edu.tw」 and a broad-pattern warning
    - 訪客名單 ▸: search; filters 有效／即將到期／已到期／已撤銷; 新增或邀請, 匯入
      - 訪客 ▸: 最後登入, 最後使用, 裝置數, 到期日, 「登出所有裝置」, 「撤銷」
    - 申請 ▸: 開關「允許申請使用」, 待審 N
    - 登入期限: 最長保持登入 ▾, 預設 ▾
    - 登入頁: 歡迎文字, 聯絡信箱, 詢問名字 (不詢問／選填／必填)
  - **路徑規則 ▸:** each rule has 路徑, 方法, 需要 (免登入／登入／登入或權杖／只限權杖), 限 (所有可登入的人／只限成員／只限外部人員)
  - **存取預覽 ▸:** 「輸入成員或 email 與路徑，查看會不會被允許」 → result plus the reason chain
- **Other sections:** 來源 IP 限制 · 變更紀錄 ▸ · 危險區 (「登出所有人」, 刪除)
- **Save feedback:** an inline 「已生效 · 復原 (10)」 replaces the old toast. Remove 「按「套用」後生效」 everywhere (`publish-view.tsx` is deleted; also `new-route-view.tsx` lines 46 and 126, and `route-view.tsx`).

### 6.2 Sign-in chooser (Portal origin, `/gateway/sign-in`)
| Screen | Copy |
|---|---|
| S1 選擇身分 | [app icon] 「登入「{App}」」, {welcomeText}. Buttons 「HsuLab 成員 — 使用實驗室帳號或 Passkey」 and 「外部人員 — 用 email 收驗證碼」. 「先不登入，返回」 (optional mode only). Footer 「有問題請聯絡 {contact}」. Language toggle 中文／English |
| S2 email | 「輸入你的 email」, 「我們會寄驗證碼與登入連結給你。」 [寄送] |
| S3 查看信箱 | 「如果 {email} 可以使用「{App}」，你會在幾分鐘內收到信。」 6-digit code; 「保持登入」 ▾ (只在這次／1 天／7 天／30 天, at most the app maximum); 「也可以在這個瀏覽器按信裡的連結」; 「沒收到？60 秒後可重新寄送」; 「換一個 email」 |
| S3′ link confirm | 「繼續登入「{App}」？」 「以 {email} 登入」 + 保持登入 ▾ + [繼續]. Wrong browser: 「請在原本申請登入的瀏覽器開啟這個連結，或在那裡輸入信中的驗證碼。」 |
| S4 名字 | 「要怎麼稱呼你？」 「這個名字會提供給「{App}」。」 [略過] (hidden when required) |
| S5 申請 | 「你還不能使用「{App}」」 「可以向負責人申請。」 「想說的話（選填）」 [送出申請]. S6: 「已送出申請，負責人回覆後會寄信到 {email}。」 |
| S5″ 無法使用 | 「你目前無法使用「{App}」，請聯絡邀請你的人。」 |
| S7 成員信箱 | 「這個 email 屬於 HsuLab 帳號，請改用「HsuLab 成員」登入。」 |
| Errors | 「驗證碼不正確，還可以再試 {n} 次。」／「驗證碼已過期，請重新寄送。」／「嘗試太多次，請稍後再試。」 Agent page during a Portal outage: 「登入服務暫時無法使用，已登入的人不受影響。」 |

**Emails** (subjects strip CR/LF; plain text like `createMailer`):
- 「{App} 登入驗證碼」: code, link, 10 分鐘內有效, 「若不是你本人操作，請忽略此信」
- Notice: 「你嘗試登入 {App}，但這個 email 目前不能使用」
- 「你已可以使用「{App}」」: URL and expiry
- 「申請未通過」
- 「{邀請人} 邀請你使用「{App}」」
- 「你使用「{App}」的權限將在 {date} 到期」

---

## 7. API endpoints

**Admin and owner** (`/api/v1/admin/app-routes`; dashboard and CLI share the same contracts):

| Method and path | Purpose |
|---|---|
| `GET /` | Overview: routes and sync summary (no publish fields) |
| `POST /` | Create (ingress default WAN; `access` object; returns receipt) |
| `PATCH /{id}` | Patch with `expectedRevision`. Field merge or 409 `{conflictingFields, by}`; 422 `gateway_config_invalid` |
| `POST /{id}/delete` | Existing; returns receipt |
| `GET /{id}/history?cursor` | Revisions |
| `POST /{id}/revert {toRevision, expectedRevision}` | Undo and rollback |
| `GET /sync?since` | Long-poll agent acks per route |
| `POST /{id}/access-preview {who:{userId}\|{email}, path, method}` | Decision and reasons (members and guests) |
| `POST /{id}/sessions/revoke` | 「登出所有人」 |
| `GET/PUT /{id}/externals` | Guest policy and patterns (≤ 100 patterns) |
| `GET /{id}/guests?status&q&cursor` | Guest list |
| `POST /{id}/guests {emails[≤500], expiresAt?, notify, note?, dryRun?}` | Add or invite; also handles bulk import with a preview |
| `PATCH /{id}/guests/{grantId}` | Expiry or note |
| `POST /{id}/guests/{grantId}/revoke` · `/restore` · `/sessions/revoke` · `/delete` | |
| `GET /{id}/access-requests` · `POST /access-requests/{rid}/approve {expiresAt?}` · `/decline` | |
| `POST /publish` | Deprecated: 200 no-op with the current version |

**Public guest flow** (Portal origin, same-origin POSTs): `GET /api/v1/gateway/authorize` (existing, extended); `GET /api/v1/gateway/sign-in?f` (chooser data: name, icon, audiences, branding, current guest); `POST …/external/{start|verify|link|profile|request|continue}`; `GET /api/v1/guest/me`; `GET /api/v1/guest/apps`; `POST /api/v1/guest/sign-out`.

**Agent** (bearer): `GET /gateway-agent/stream`; `POST /redeem` (principal union); `POST /sessions/revoke`; `POST /usage` (adds session lastSeen batches per minute); `POST /report` (adds `routeErrors` and `accessGeneration`); probe endpoints unchanged.

**CLI** (`hsulab-cli/internal/cmd/route/flags.go`, `expose.go`, `route.go`):
- `--access public|sso|roles|external|sso+external`, `--guest-pattern` (repeatable, `!` for deny), `--guest EMAIL`, `--guest-max-session 7d`.
- `--rule PREFIX[:M]=MODE[@members|@externals]`.
- New `hsulab route guests list|add|revoke|import`, `hsulab route requests …`, `hsulab route history`, `hsulab route revert <rev>`.
- `--publish`, `--no-publish` and `route publish` become no-ops with a notice; remove `publishAfterChange`.
- Output shows `已生效` from the receipt and the sync poll.

---

## 8. Cleanup, TTLs and rate limits

**Cleanup.** A new job `startGuestHousekeeping` runs every 60 s. Long-tail deletes go into `retention.ts pruneHistory`.

| Data | Lifetime | Cleanup |
|---|---|---|
| Chooser flow token | 10 min | Stateless HMAC; nothing stored |
| `ExternalSignInFlow` | Code 10 min, link 15 min | Deleted 24 h after creation (kept that long for the daily quota) |
| `GatewayCode` | 60 s | Existing prune |
| `ExternalSession` / `GatewaySession` | `expiresAt` | Deleted on expiry (housekeeping, bumps the generation); cascades from grant, Portal guest session, person and route |
| `ExternalPortalSession` | Chosen, ≤ global cap | Deleted 1 day after expiry or revocation |
| `ExternalGrant` ACTIVE with expiry | `expiresAt` | Sessions end at expiry (the snapshot carries the min expiry); row deleted 30 days later. Reminder 7 days before (`reminderSentAt` dedupe) |
| `ExternalGrant` REVOKED | While the route exists | Intentional deny tombstone; the owner can 「移除」 it |
| `ExternalAccessRequest` | PENDING 14 d → deleted; DECLINED kept until the 7 d cooldown ends → deleted; APPROVED deleted immediately | |
| `ExternalPerson` | Deleted when it has no grants, requests or sessions and `lastSeenAt` is more than 30 days old | Daily |
| `AppRouteRevision` | 50 per route, 180 days | Retention; cascades on route delete |
| `GatewayConfigVersion` | 200 versions or 7 days | Retention |
| Route leases | Existing | Now commit through `RouteChangeService` |
| Agent memory | Tombstones until session expiry; `local` pruned by `issuedAt`; limiters and signer cache bounded | In-process |

**Rate limits.** Per-IP limits use the shared `rateLimit`/`overLimit` (`RateLimitBucket`, one count for every replica) keyed by `sourceKey` (IPv6 /64). The others count DB rows.
- `start`: 10 per 10 min per IP; per email 1 per 60 s and 5 per day; 200 per hour per route; 1000 per hour globally (then 「暫時無法寄信」).
- `verify` and `link`: 30 per 10 min per IP; 5 attempts per flow.
- Requests: 1 PENDING per person per route, 50 PENDING per route.
- Agent `/_hsulab/login`: 60 per minute per IP in memory.
- Cloudflare Turnstile stays an optional later measure if abuse shows up; it is not in the default flow.

---

## 9. Security analysis

| Threat | Mitigation |
|---|---|
| Email or allowlist enumeration | Identical 200 response; mail is queued asynchronously so timing is flat; the admission result and the member-email check happen only after the email is proven |
| Mail bombing or cost | The limits in §8; the notice email carries no code |
| Code brute force | 6 digits, 5 tries per flow, 5 flows per email per day, codes stored as HMAC |
| Mail scanners consuming the link | Link is bound to the requesting browser's `gflow` cookie, the GET has no side effects, and confirmation is a POST |
| Cross-device link phishing | Never completes outside the cookie-bound browser |
| Login CSRF | Existing agent state cookie plus the `stateHash` stored in the flow and code; same-origin checks on every Portal POST; logout requires a POST with `Sec-Fetch-Site` |
| Open redirect | Agent validates `return`; Portal `routeReturnTarget` enforces the host |
| Spoofed identity headers | All new headers are in `IDENTITY_HEADERS` (and `authResponseHeaders`), with an e2e spoofing test |
| Guest mistaken for a member upstream | `kind` claim, `external:` sub prefix, no roles or username, member emails rejected on the external path |
| Overly broad patterns | Reject `*@*` and domains with fewer than 2 literal labels; warn on public-suffix patterns; show punycode next to Unicode |
| Owner overreach | Owners can admit people only to their own routes; admins see all; every grant and pattern change is audited |
| Stale, replayed or tampered state | Signature, monotonic generation, `issuedAt` not in the future, digest chain on deltas, deterministic snapshots |
| Revocation latency | About 1 s via the stream; logout tombstones take effect instantly on the agent that handled the logout |
| Portal outage | Protected paths fail closed after 300 s (unchanged); guest and member sign-in unavailable; public paths keep working |
| Agent memory DoS | Sessions exist only after a verified email; 5 per person per route; alerts on counts |
| Cookies | `__Host-` prefix, Secure, HttpOnly, SameSite=Lax, Path=/, random per app host; the guest Portal cookie is separate and never accepted for the dashboard or OIDC; 只在這次 = no Max-Age plus a 12 h server TTL |
| PII | Logs hash emails; audit stores the email for owners (30-day retention); data is bounded by the TTLs in §8 |
| Rollback reintroducing a blocked upstream | Revert goes through `checkRouteInput` and `configProblems` again |
| Concurrent admins | Field merge or 409 that names the other editor; advisory lock serializes compiles |

**Audit events:** `app_route.update`, `.revert`, `.sessions_revoke`; `guest.code_requested` (email hash and domain), `guest.sign_in`, `guest.sign_out`; `guest.grant.add`, `.revoke`, `.restore`, `.expire`, `.import`; `guest.pattern.change`; `guest.request.create`, `.approve`, `.decline`.

---

## 10. Performance budget

| Item | Target |
|---|---|
| `/check` CPU | ≤ 50 µs p99 (map lookups, compiled matcher). JWS cached per credential and host for ≥ 30 s (ES256 sign ≈ 40 µs on a miss) |
| Added p99 overhead through Traefik | ≤ 1 ms, for public, SSO, guest and identity alike (existing release gate) |
| Portal or DB calls per request | Zero (asserted by a counter in e2e) |
| Propagation p95 | Policy ≤ 0.5 s, routing ≤ 1 s |
| Snapshot build | ≤ 50 ms for 10k sessions, ≤ 500 ms for 100k, once per generation per replica |
| Delta apply | ≤ 2 ms for 100 ops |
| Agent RSS | ≤ 150 MB at 100k sessions |
| Agent ack writes | ≤ 1 per second per agent |

---

## 11. Phases (each one ships safely on its own)

**Phase 0: faster propagation, behavior unchanged.**
- Config moves onto `/stream` (keep `/config`) and acks are added.
- `GenerationWatcher` POLL_MS goes to 200 ms, and snapshots are cached per generation.
- Deterministic REPEATABLE READ snapshot.
- Traefik `providersThrottleDuration=200ms` (`shared-traefik.mjs`, `render.mjs`).
- Config format 2 with one router per route, agent-side rule matching and the `/_hsulab/` prefix router.
- Per-route quarantine replaces whole-config refusal.
- Render only when the routing projection changes.
- Publish still exists.
- Exit criterion: propagation measured below 1 s in e2e.

**Phase 1: auto-apply.**
- `RouteChangeService`, `ConfigCompiler`, `AppRouteRevision`, field merge, revert, sync endpoint, the 已生效／復原 UI and history UI.
- Publish becomes a no-op; `removals.ts` and `publishLeaseRemovals` are removed.
- WAN default; widening confirms; probe preflight.
- CLI no-ops.
- Cutover script `scripts/gateway-pending-check.ts` refuses the migration while unpublished drafts exist.
- Prerequisite: `expose-followup` merged.

**Phase 2: access model, members only.**
- Columns and enum rename with backfill, the new `access` contract (old flat enum still accepted and mapped), rule `audience`.
- Identity on 免登入 routes.
- `/_hsulab/login`, `logout`, `me` (including `prompt=none`).
- Access preview, 「登出所有人」, multi-level 誰可以開啟 UI with 外部人員 hidden.
- Prerequisite: `gateway-identity` merged with the `kind` claim.

**Phase 3: external people core.**
- Models and triggers, chooser, code and magic link, allowlist and patterns, guest Portal session and `/guest` page, guest sessions in the snapshot.
- **Deltas** (session counts can now grow).
- Guest list with revoke, session duration choice, housekeeping, rate limits, audits, bilingual mail and pages, guest claims.

**Phase 4: lifecycle.**
- Request access with push actions, invitations, bulk import with preview, expiry reminders, owner digests, guest last seen and devices, global deny list for disposable domains (admin).

**Phase 5: hardening.**
- Load tests at scale, optional `LISTEN/NOTIFY`, `/metrics`, docs, drop the legacy `access` column and the `/state` and `/config` endpoints.

---

## 12. Test plan

**Unit** (`node --test`):
- Rule matcher table: longest prefix, method precedence, audience.
- `decide()` matrix: mode × principal × audience × roles × freshness.
- `ExternalAdmission` order (revoked > grant > deny > allow).
- Pattern grammar and normalization: IDN, uppercase, `*.` multi-label, rejected broad patterns.
- Return-path validator fuzz; `widening()`; field-merge logic; config compile quarantine.
- Delta property test: `apply(delta(a,b), a) ≡ b` and digest equality.
- Snapshot determinism across two builds.
- Header projection and stripping; cookie attributes.

**Integration** (isolated DB, as the existing `*.integration.ts`):
- Change → version in the same transaction; concurrent PATCH merge and 409; revert revalidation; lease expiry through the service.
- Full guest flows: code, link with and without the cookie, request → approve or decline → mail fake, invite with expiry.
- Enumeration: identical bodies, and timing spread within noise across admitted, unknown and member emails.
- Each housekeeping table and cascade.
- Guest cookie rejected by `authenticateRequest` and the OIDC interaction.

**E2E** (`apps-gateway.e2e.ts`, pinned Traefik 3.7.13):
- Propagation p95 for policy vs routing; Traefik reload count unchanged for policy edits.
- WAN-disabled quarantine leaves other routes working.
- 免登入 with and without a session; `/_hsulab/*`.
- External sign-in end to end; revoke → denied within 1 s.
- Header spoofing; Portal outage 300 s; agent restart replaying the delta chain; a fresh agent denies.

**Dashboard:** component tests for the settings tree, undo countdown, sync states and chooser screens; visual check on desktop and mobile (still an open item in `GATEWAY-ACCESS-PLAN.md`).

**Load** (autocannon or k6):
- `/check` direct and through Traefik for public, member, guest and JWS miss/hit at 5–10k rps.
- 100k-session state; a 50 sign-ins/s delta storm during load.
- Measure p99 overhead, RSS, GC pauses, snapshot build time and propagation under load.

---

## 13. Migration of existing data
- `access`: PUBLIC → `accessMode=PUBLIC, membersEnabled=true`; SSO → `SIGN_IN` with any account; SSO_ROLES → `SIGN_IN` with roles (stay on `Application.roles`). `externalsEnabled=false` for all.
- Rule enum values renamed; `audience=ANY`.
- Seed `AppRouteRevision(current, source=MIGRATION)` for every route.
- Existing routes keep their ingress; only new routes default to WAN.
- Version numbers continue from the current maximum.
- The legacy `access` column stays derived for one release.
- Unpublished drafts at cutover: by default the cutover check blocks until zero are pending (see Q2).
- Docs to update: `docs/GATEWAY-ACCESS-PLAN.md` (v2 section), `GATEWAY-IDENTITY.md` (`kind`, guest claims, `/_hsulab/*`), a new `docs/GATEWAY-GUESTS.md` (owner guide and guest FAQ), REQUIREMENTS.md decision log, CLI docs.

---

## 14. Features you didn't list
**Included above:**
- branding and contact on the chooser
- bilingual guest pages and mail (international collaborators)
- access preview
- silent SSO (`prompt=none`)
- 「登出所有人」 emergency button
- guest last seen and devices
- bulk import with dry run
- expiry reminders
- owner notifications with push approve and decline
- maintenance page showing the app's reason and alternative link
- per-route quarantine status
- `/metrics` (decisions by outcome, check latency, generation lag, snapshot bytes, session counts, mail outcomes, guest funnel)
- guest self-service `/guest` page
- disposable-domain deny list

**Deferred:**
- per-rule role restriction
- an owner-facing access log of who opened the app and when (privacy decision needed)
- guest 「刪除我的資料」
- back-channel logout notification to apps that keep their own sessions; document instead: re-read the identity header on every request
- 「維護中僅成員可進入」

---

## 15. Open questions that need your decision
1. **Reserved path prefix.** I recommend keeping `/_hsulab/` (already reserved and in use for the callback) rather than `/.hsulab/`.
2. **Unpublished drafts at cutover.** Block the migration until an admin publishes or reverts them (recommended), or apply them all automatically?
3. **Cross-app sign-in for guests.** Should a guest's Portal session let them into a second app they're admitted to without a new code, within the duration they chose? I recommend yes.
4. **Global cap on how long a guest stays signed in.** I recommend 30 days, with each app's maximum at or below it (app default 7 days).
5. **Failed upstream probe.** Warn and ask for confirmation (recommended), or block the save?
6. **Who approves access requests.** Route owner only, with admins as fallback when there is no owner (recommended), or always owner plus all admins?

### Critical Files for Implementation
- /Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/app-routes/gateway-access.ts
- /Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/app-routes/gateway-agent.ts
- /Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/gateway/gateway.ts
- /Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/app-routes/gateway-config.ts
- /Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/app-routes/routes.ts (plus `store.ts`, `leases.ts`, `prisma/schema.prisma`, `apps/dashboard/src/features/app-routes/components/route-view.tsx`)

---

## Addendum: app directory API and signed webhooks

These changes fold into the plan above, by section. Nothing here touches the per-request gateway path: lookups and webhooks run on Portal and its database. The agent changes in only three places:
- Its snapshot keeps only tokens that have gateway scope.
- It accepts a rotated token's old hash during the overlap window.
- It adds a `sid` claim to the identity header.

One earlier decision changes. In §5.1 a guest's `sub` was global (`external:<personId>`). It is now **per app**, as requested; see A.1.

---

## A.1 Identifiers (changes §5.1)

**Members:** `sub` = Portal `User.id`, unchanged and the same in every app.

**Guests:** `sub = "external:" + base32(HMAC-SHA256(K_sub, routeId ‖ normalizedEmail))[0..26]`.
- `K_sub` is derived with HKDF from `OIDC_STORAGE_KEY`, info `hsulab-guest-sub/v1`.
- It stays the same for one app and one email: across revoke and restore, across grant deletion and re-adding, and after the `ExternalPerson` record is cleaned up.
- It differs between apps, so two apps cannot link the same guest.
- It is stored as `ExternalGrant.subject`, unique per route, so a lookup is one index hit.
- The guest's `X-HsuLab-Identity` header and the plain `x-auth-request-user` header carry this same per-app `sub`.

**New `sid` claim** (both kinds, coordinate with the `gateway-identity` branch):
- `sid = base64url(sha256("hsulab-sid/v1" ‖ session.tokenHash))[0..22]`.
- Both the agent and Portal can compute it from the stored hash, and it cannot be reversed into the cookie.
- Apps use it to match their own local sessions to `session.revoked` webhooks.

---

## A.2 Domain model additions (extends §2)

```prisma
enum AccessTokenScope { GATEWAY  DIRECTORY }
model AccessToken {                     // additions
  scopes             AccessTokenScope[] @default([GATEWAY])
  /// Rotation overlap: the previous secret keeps working until previousValidUntil.
  previousHash       String?   @unique
  previousValidUntil DateTime?
  rotatedAt          DateTime?
}
// DIRECTORY needs kind=SERVICE and exactly one bound route (checked in code and by a deferred constraint trigger).

model ExternalGrant {                   // addition
  subject String @db.VarChar(40)        // per-app guest sub (A.1)
  @@unique([routeId, subject])
}

enum SubjectKind { MEMBER  EXTERNAL }
/// People an app has actually seen (first gateway session); scope for listing, webhooks and "lost access" answers.
model AppSubjectLink {
  routeId      String @db.Uuid
  route        AppRoute @relation(fields:[routeId], references:[id], onDelete: Cascade)
  subject      String @db.VarChar(64)   // user uuid or external:… sub
  kind         SubjectKind
  userId       String? @db.Uuid         // FK SetNull
  grantId      String? @db.Uuid         // FK SetNull
  canOpen      Boolean
  stateHash    String  @db.Char(64)     // hash of the last view sent in a webhook
  firstSeenAt  DateTime @default(now())
  lastSeenAt   DateTime?
  lostAccessAt DateTime?                // set when canOpen becomes false; row deleted 90 d later
  @@id([routeId, subject])
  @@index([lostAccessAt])
}

enum WebhookState { ACTIVE  FAILING  DISABLED }
model WebhookEndpoint {
  id                 String @id @default(uuid()) @db.Uuid
  routeId            String @db.Uuid
  route              AppRoute @relation(fields:[routeId], references:[id], onDelete: Cascade)
  url                String @db.VarChar(2048)
  events             String[]                 // subset of the catalog in A.4
  secretCiphertext   String                   // AES-256-GCM, HKDF from OIDC_STORAGE_KEY (as ApplicationSso)
  previousCiphertext String?                  // during rotation: both secrets sign
  previousUntil      DateTime?
  state              WebhookState @default(ACTIVE)
  failingSince       DateTime?
  lastSuccessAt      DateTime?
  lastErrorCode      String? @db.VarChar(40)  // fixed codes, never response bodies
  nextSeq            BigInt @default(1)
  createdAt          DateTime @default(now())
  events_            WebhookEvent[]
  @@index([routeId])                          // at most 3 per route (checked in code)
}
enum DeliveryState { PENDING  DELIVERED  DEAD }
model WebhookEvent {                          // transactional outbox
  id            String @id @default(uuid()) @db.Uuid   // the webhook-id header
  endpointId    String @db.Uuid
  endpoint      WebhookEndpoint @relation(fields:[endpointId], references:[id], onDelete: Cascade)
  seq           BigInt
  type          String @db.VarChar(40)
  subject       String? @db.VarChar(64)
  coalesceKey   String? @db.VarChar(120)               // endpoint|subject|type while PENDING
  payload       Json
  state         DeliveryState @default(PENDING)
  attempts      Int @default(0)
  nextAttemptAt DateTime @default(now())
  lastStatus    Int?
  lastErrorCode String? @db.VarChar(40)
  occurredAt    DateTime @default(now())
  deliveredAt   DateTime?
  expiresAt     DateTime                                // occurredAt + 24 h retry window
  @@unique([endpointId, seq])
  @@index([state, nextAttemptAt])
  @@index([coalesceKey])
}
model WebhookCursor { id Int @id @default(1)  generation BigInt @default(0) }   // derivation progress
```

**Triggers:**
- Extend the existing `gateway_auth_token` trigger's `UPDATE OF` list with `scopes`, `previousHash` and `previousValidUntil`.
- New trigger `webhook_session_ended`: on DELETE of `GatewaySession` or `ExternalSession` where `OLD.expiresAt > now()` (revoked or logged out, not expired), and only when the route has an ACTIVE endpoint subscribed to `session.revoked`, insert a `WebhookEvent`. It runs in the revoking transaction, so the event cannot be lost.

---

## A.3 App directory API (extends §7)

**Authentication** (`apps/api/src/features/app-directory/auth.ts`, new):
- A separate middleware, `authenticateAppToken`. It is deliberately not `authenticateRequest`, so CLI OIDC Bearer tokens and personal tokens never match.
- It accepts only a `SERVICE` token with `DIRECTORY` scope and exactly one bound route. Matching is on `tokenHash`, or on `previousHash` while still inside `previousValidUntil`.
- A revoked, expired or wrongly scoped token, or an unknown value, always gets the same `401 invalid_token`.
- "me" in the paths means the app the token is bound to.

**Scope for one app:**
- **Visible** = people who can open the app right now, plus `AppSubjectLink` rows that lost access less than 90 days ago. The second group lets apps deprovision people.
- **Can open now** uses the same pure policy objects as the gateway (`MemberAudience`, `ExternalAdmission`, §1.2), applied to the route's default requirement:
  - **Member:** `ACTIVE`, not `mfaRecoveryRequired`, `membersEnabled`, and holds a required role (or the app allows any account).
  - **Guest:** `externalsEnabled`, an ACTIVE unexpired grant, and the person is not a member.
- On 免登入 routes, "can open" means admitted for optional sign-in by an enabled audience.
- Anyone else gets `404 not_found`, with the same body and the same single-query code path as a nonexistent `sub`.

**Endpoints** (Portal origin, outside the gateway):

| Method and path | Behavior |
|---|---|
| `GET /api/v1/apps/me` | `{app:{id, name, host}, audiences:{members, externals}, scopes, token:{id, rotatedAt, previousValidUntil}}` |
| `GET /api/v1/apps/me/users/{sub}` | One user (`AppUser`) or 404 |
| `POST /api/v1/apps/me/users/lookup {subs?: [≤100], emails?: [≤100]}` | `{users:[AppUser], notFound:[input]}`. Email lookup is limited to the same scope, so it reveals nothing outside it |
| `GET /api/v1/apps/me/users?cursor&updatedSince&limit≤200` | **Linked people only** (those who have actually used the app), for a full sync. Members who could sign in but never visited are not listed; they can still be looked up by `sub` |

**`AppUser` response shape:**
```text
{ sub, kind:"member"|"external",
  preferred_username?, email, name?, picture?, roles?,        // roles: members only; same set as the identity header
  status: "active"|"disabled"|"restricted"                     // members (restricted = MFA recovery)
        | "active"|"revoked"|"expired",                        // guests
  canOpen, audiences:["members"|"externals"], accessExpiresAt?, // guest grant expiry
  lastSeenAt?, updatedAt }
```

**Caching:**
- Responses carry a strong `ETag` (hash of the canonical body), `Cache-Control: private, max-age=30, must-revalidate` and `Vary: Authorization`.
- `If-None-Match` returns 304, and a 304 still counts against the rate limit.

**Rate limits:**
- Each token gets a directory budget separate from its gateway `rateLimit`: default 600 requests per minute, owner-configurable from 60 to 6000. A batch call counts as one request, with at most 100 subjects.
- The directory meter counts in each replica's memory, so the effective limit is up to N× with N replicas. This is documented. It stays on the request path on purpose; the shared `RateLimitBucket` limiter can take it over if abuse shows up.
- Over the limit: `429` with `Retry-After`.

**Usage tracking:**
- Calls are counted in memory and written once a minute to `lastUsedAt` and `useCount`, like the agent's token usage. There is no DB write per request.
- An aggregated audit event `app_directory.usage {tokenId, requests, lookups}` is written once a minute per token.

**Token management** (extends `features/access-tokens/routes.ts`):
- `POST /api/v1/admin/app-routes/{id}/service-tokens {name, scopes, rateLimit?, directoryRateLimit?, expiresAt?}`. The secret is shown once. The route owner or an admin may call it (Q7).
- `POST /api/v1/admin/access-tokens/{id}/rotate {overlapHours: 0–24, default 1}` requires recent verification. It returns the new secret once and moves the old hash to `previousHash`.
- Revoke works as today and clears `previousHash`.
- The UI lives under 應用路由 › {route} › 服務權杖 and shows scopes, last use, the end of any rotation overlap, and a 90-day inactivity flag.

---

## A.4 Signed webhooks (new)

**Recommended scheme: [Standard Webhooks](https://www.standardwebhooks.com/) v1, HMAC-SHA256 with a secret per endpoint.**
- Headers: `webhook-id` (= `WebhookEvent.id`), `webhook-timestamp` (Unix seconds), `webhook-signature: v1,<base64(HMAC(secret, id.timestamp.body))>`.
- During a rotation both signatures are sent, space-separated.
- Why HMAC and not ES256 with the gateway JWKS:
  - Maintained verifier libraries exist for every language, and one leaked secret affects only one endpoint.
  - The gateway identity key stays dedicated to identity assertions, so a webhook body can never be confused with an identity header.
  - Using the JWKS would also mean using the identity private key on a second, non-agent path.
- Standard Webhooks' asymmetric `v1a` (Ed25519) can be added later if an app wants verification without a shared secret.

**Event catalog.** The payload always has the form `{type, seq, occurredAt, app:{id, host}, data}`:

| Type | Trigger | `data` |
|---|---|---|
| `user.updated` | Name, username, email or picture changed | `{user: AppUser, changed:[fields]}` |
| `user.disabled` / `user.enabled` | Member status changed | `{user}` |
| `roles.changed` | Member roles changed | `{user, added, removed}` |
| `access.granted` / `access.lost` | `canOpen` flipped (role, route policy, grant, status) | `{user, reason}` |
| `session.revoked` | Logout, 「登出所有人」, Portal session revoked, guest signed out | `{sub, kind, sid, reason}` |
| `guest.revoked` / `guest.expired` | Grant revoked or expired | `{user}` |
| `route.access_changed` | Route audiences, mode or rules changed | `{access:{mode, members, externals}, revision}` |
| `ping` | 「傳送測試」 button | `{}` |

- Payloads carry the **current view** of the user (the same schema as the API), so apps don't need to fetch it again.
- `seq` increases per endpoint. Receivers drop events with a lower `seq` than one already processed for the same `sub`.

**Deriving events** (`features/app-directory/webhook-deriver.ts`):
- One leader runs it across replicas (`pg_try_advisory_lock`). It is coalesced to one pass per second and woken by `GenerationWatcher`.
- Each pass:
  1. Read `WebhookCursor.generation`.
  2. Use the in-memory snapshot delta (§4.5) to find affected users, guests and routes.
  3. Recompute `AppUser` for the affected `AppSubjectLink` rows of routes that have ACTIVE endpoints.
  4. Compare against `stateHash`.
  5. Insert events and update `stateHash`, `canOpen` and `lostAccessAt` in one transaction.
  6. Advance the cursor.
- **Self-healing:** after a leader restart there is no previous snapshot to diff against, so the first pass does a full reconcile of linked subjects against `stateHash`. A missed generation therefore produces late events, never lost ones.
- `session.revoked` comes from the trigger in A.2, because the deriver cannot reconstruct sessions after the fact.
- **Coalescing:** while a PENDING event with the same `coalesceKey` (endpoint, subject, type) exists, the deriver updates its payload and `seq` in place instead of adding a row. A burst of role edits becomes one delivery.
- `AppSubjectLink` rows are upserted at redeem time (member and guest) and their `lastSeenAt` comes from the agent's per-minute usage batch.

**Delivery** (`webhook-sender.ts`, a background job on every replica):
- Rows are claimed with `FOR UPDATE SKIP LOCKED`, so replicas never send the same event twice.
- Concurrency: at most 4 per endpoint, 32 globally.
- Timeouts: 5 s to connect, 10 s total. `redirect: "error"`. At most 1 KB of the response body is read and then discarded.
- `2xx` counts as delivered. `410` disables the endpoint. `429` and `5xx` honor `Retry-After`. Any other `4xx` is retried a few times, then dead-lettered.
- Backoff with ±20% jitter: 5 s, 30 s, 2 m, 10 m, 30 m, 1 h, 2 h, 4 h, 8 h. That fits inside the 24 h `expiresAt`; afterwards the event becomes `DEAD`.
- An endpoint that has failed continuously for 6 h becomes `FAILING` and notifies its owner (new topic `apps.webhook_failing`). After 3 days it becomes `DISABLED`; while disabled, events stop being generated (no backlog builds up). Re-enabling triggers a full reconcile so the app catches up.

**Destinations: SSRF-safe** (validated when saved and again on every send):
- **Public HTTPS** (`https://host[:port]/path`):
  - DNS is resolved at send time. Every resulting address must pass `targetProblem(addr, [], blocked, allowAny=true)` and must not be RFC 1918, ULA or CGNAT space.
  - The connection is pinned to the checked IP (undici `connect.lookup`), which defeats DNS rebinding.
- **Internal:** an IP literal inside the approved upstream networks, checked exactly like a route upstream with `targetProblem`, including `ALWAYS_BLOCKED`, the cluster ranges and operator blocks. `http` is allowed only here, matching the existing upstream policy.
- **Default suggestion in the UI:** the route's own upstream plus a path such as `/hsulab/webhook`.
- URLs with credentials or fragments are rejected. Paths are at most 2048 characters.
- **Deployment:** Portal's egress NetworkPolicy must allow the approved networks and HTTPS to the internet. This is an explicit infrastructure change in `deploy/k8s`.

**Replay protection for receivers:**
- The verification snippets (added to `docs/GATEWAY-IDENTITY.md` and `examples/`) reject timestamps more than 5 minutes off and deduplicate by `webhook-id` for 10 minutes.
- Portal never reuses an id. A manual 「重送」 keeps the original id and gets a fresh timestamp.

**Management API:**
- `GET/POST /api/v1/admin/app-routes/{id}/webhooks`
- `PATCH /api/v1/admin/app-routes/{id}/webhooks/{wid}` (url, events, enabled)
- `POST …/{wid}/delete`
- `POST …/{wid}/rotate-secret {overlapHours ≤ 24}` (recent verification; the secret is shown once, like SSO secrets)
- `POST …/{wid}/test`
- `GET …/{wid}/deliveries?state&cursor`
- `POST …/deliveries/{eid}/redeliver`

**UI:** 應用路由 › {route} › 整合 ▸
- 服務權杖
- Webhook ▸: 網址, 事件, 狀態 (正常／傳送失敗中／已停用), 最近傳送 (status code, attempt count, time), 失敗清單 with 重送, 「傳送測試」, 「更換密鑰」

---

## A.5 Cleanup (extends §8)

| Data | Lifetime |
|---|---|
| `WebhookEvent` DELIVERED | Deleted 24 h after delivery (kept for 「最近傳送」) |
| `WebhookEvent` DEAD | Shown 7 days, then deleted |
| `WebhookEvent` PENDING past `expiresAt` | Becomes DEAD |
| `WebhookEndpoint` | Cascades when the route is deleted. A DISABLED endpoint generates no events |
| `previousCiphertext` and token `previousHash` | Cleared by housekeeping when their overlap ends |
| `AppSubjectLink` | Deleted 90 days after `lostAccessAt`; cascades when the route is deleted. A guest grant that is deleted outright (not revoked) emits `guest.revoked` and starts that 90-day timer |
| `WebhookCursor` | One row |
| Directory usage counters | In memory, flushed every minute |

---

## A.6 Security analysis (extends §9)

| Threat | Mitigation |
|---|---|
| Leaked directory token | Covers one app and only the people visible to it. Separate `DIRECTORY` scope (a gateway token cannot read the directory, and the reverse); revocable, rotatable, rate-limited; usage audited; 90-day inactivity flag |
| Enumeration through the API | Same 404 and same code path for "not in scope" and "doesn't exist"; email lookup limited to scope; listing returns linked people only; member `sub`s are UUIDs; guest `sub`s are per-app HMACs and cannot be guessed |
| Linking guests across apps | Guest `sub` differs per app |
| Personal token or CLI token used on the app API | Rejected by `authenticateAppToken` |
| Too much personal data | Fixed field set; no IP addresses or device details; roles match what the identity header already exposes |
| Forged or replayed webhooks | HMAC over id, timestamp and body; receivers check the timestamp and deduplicate by id; secret encrypted at rest and shown once; dual signatures during rotation |
| SSRF through the webhook URL | https or approved-network IP literals only; DNS checked and pinned at send time; no redirects; hard blocks always apply; fixed error codes, never response bodies |
| Personal data in transit | TLS for public destinations; plaintext only to approved lab networks (same rule as upstreams) |
| Webhook storms or DoS | Coalescing, per-endpoint and global concurrency limits, bounded retry window, auto-disable stops generation |
| Duplicate events from several replicas | Leader lock for derivation; `SKIP LOCKED` for sending; `seq` unique per endpoint |
| Missed events | Session revocations come from a trigger inside the same transaction; everything else is caught by the `stateHash` reconcile |
| Effect on the gateway hot path | None: everything runs on Portal and the DB. The agent only filters its token map by scope and keeps the old hash during an overlap |

---

## A.7 Phases (updates §11)

- **Phase 2:**
  - Add `scopes`, rotation, and owner-created service tokens.
  - Add the `sid` claim (coordinated with `gateway-identity`).
  - Add `AppSubjectLink` and **directory API v1 for members**: `/apps/me`, by `sub`, lookup, list.
  - The API has no dependency on the access-model changes beyond the eligibility objects.
- **Phase 3:** add guests to the directory API (per-app `sub` stored as `ExternalGrant.subject`, guest statuses).
- **Phase 4** (alongside request access and invitations): webhooks, meaning endpoints, outbox, deriver, sender, SSRF guard, dead letters and UI, the `session.revoked` trigger, the `apps.webhook_failing` topic, and the egress NetworkPolicy change. Ships disabled per app until an owner configures an endpoint.
- **Phase 5:** load tests for the directory API and webhooks; publish the receiver examples (Node, Python, Go) next to the identity examples.

---

## A.8 Tests (extends §12)

**Unit:**
- Eligibility: one table shared with `decide()`, asserting gateway and API agree for every member, guest and policy combination.
- Guest `sub` derivation is stable and differs per app.
- `sid` derivation is identical in Portal and agent.
- ETag and 304.
- Standard Webhooks signature against the spec's reference vectors, including dual-signature rotation.
- Backoff schedule and expiry.
- SSRF validator table: IP literals, blocked ranges, IPv6 mapped addresses, credentials in the URL, redirects, plus DNS rebinding with a fake resolver and a pinned lookup.
- Event derivation from synthetic snapshot deltas.

**Integration (DB):**
- 404 uniformity (body and timing) for not-in-scope, nonexistent and other-app `sub`s.
- Scope enforcement: gateway-only token gets 401 on the API; directory-only token is denied at the gateway.
- Rotation overlap works, then ends.
- A role change produces `roles.changed` and `access.lost` with the right payload. Disable and enable. Guest revoke and expiry. Logout produces `session.revoked` with a matching `sid`.
- Coalescing of a burst into one event.
- Two sender replicas deliver each event exactly once.
- Leader restart triggers a reconcile with no loss.
- Dead-letter, redeliver, auto-disable, re-enable reconcile.
- Each cleanup rule in A.5.

**E2E:** the whoami example gains a webhook receiver and a "fetch current user" button. Verify the signature, replay rejection, revocation reflected through both the API and webhooks, and that the per-request gateway path still makes zero Portal or DB calls.

**Load:**
- Directory API at 200 rps with batches of 100: p99 latency and DB query count per request.
- A role change affecting 5k linked subjects: number of events after coalescing, time to drain, bounded memory, and no effect on agent propagation latency.

---

## A.9 New open questions (added to §15)

7. **Service-token permissions:** may app owners create service tokens (directory or gateway scope) for their own routes? Today `/api/v1/admin/access-tokens` is admin-only. I recommend yes, limited to routes they own, with every token audited.
8. **What the user list returns:** should `GET /apps/me/users` list only people who have actually used the app (recommended), or everyone currently eligible? For an "any HsuLab account" app, the second option would hand every member's email to that app.

### Critical files for this addendum
- `/Users/henry753951/Developer/projects/lab-website/portal/prisma/schema.prisma`
- `/Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/access-tokens/routes.ts`
- `/Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/gateway/gateway.ts` (`buildAccessState`: filter tokens by scope, `previousHash`, upsert `AppSubjectLink` at redeem)
- `/Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/app-routes/gateway-access.ts` (shared eligibility objects, `sid`)
- `/Users/henry753951/Developer/projects/lab-website/.worktrees/portal-identity/apps/api/src/features/app-routes/gateway-identity.ts` (`kind` and `sid` claims, per-app guest `sub`)
- New: `/Users/henry753951/Developer/projects/lab-website/portal/apps/api/src/features/app-directory/{auth.ts,routes.ts,webhook-deriver.ts,webhook-sender.ts,destinations.ts}`
