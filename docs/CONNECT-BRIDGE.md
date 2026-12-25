# HsuLab Connect bridge (Portal side, S2)

Portal's half of the contract with HsuLab Connect (`hsulab-connect`, design doc rev. 4 §4.3 and
PROTOCOL.md §6, §12.1). Code: `apps/api/src/features/connect-bridge/`. Connect calls only the
endpoints below; Portal never calls Connect and never waits on it.

| # | Endpoint | Caller and auth |
|---|---|---|
| P1 | `GET /api/v1/connect-bridge/stream` | connect-api, bridge credential, scope `stream:read` |
| P2 | `GET /api/v1/connect-bridge/stream-keys` | public |
| P3 | `POST /api/v1/connect-bridge/notify` | connect-api, scope `notify:write` |
| P4 | `POST /api/v1/connect-bridge/leases/renew` | connect-api, scope `leases:write` |
| P5 | `POST /api/v1/connect-bridge/machine-events` | connect-api, scope `routes:write` |
| P8 | `POST /api/v1/connect-bridge/machine-changes` | connect-api, scope `notify:write` |
| P6 | `POST /api/v1/me/connect-token` | dashboard (session cookie, same-origin POST) or CLI (Portal API access token) |
| P7 | `GET /.well-known/connect-token-keys.json` | public |

The OpenAPI document (`apps/api/openapi.json`, tag `connect-bridge`) lists the same shapes.

## Configuration

Portal:

- `CONNECT_SEALING_KEY` (32+ random characters, e.g. `openssl rand -base64 32`). It seals Portal's
  two Connect signing keys (STREAM Ed25519, TOKEN ES256) and the forwarded push tokens. Unset:
  every endpoint above answers `503 {"error":"connect_bridge_not_configured"}` and nothing else in
  Portal changes. Changing it makes the sealed keys unusable: Portal creates new keys at once,
  and Connect picks them up through P2/P7 (an unknown `kid` triggers a refetch).
- `CONNECT_MEMBER_PUBLIC_KEYS` (optional, raw public keys, base64url, comma-separated) lists the member keys
  that P2 publishes; none is ever removed. `CONNECT_MEMBER_KEY` (optional, base64 PKCS#8 DER Ed25519 private
  key) is the one that adds a member's new Passkey to the member's chain ("Passkeys for the signing chain"
  below). Portal does not start when its public key is not in the list. Publish a key two hours before it
  signs. Setup: `deploy/k8s/README.md`, "Connect member key".
- `CONNECT_AUDIENCE` (default `https://connect.hsulab.net`). The Connect origin: the only allowed
  P6 `resource`, the JWT `aud`, and the origin of the only push action target.

Connect (connect-api):

- `HSULAB_PORTAL_BRIDGE_TOKEN`: the bridge credential, from a Kubernetes Secret.
- Portal's internal origin for P1–P5, and `https://portal.hsulab.net` for P2/P7 and as JWT `iss`.

## Bridge credential lifecycle (decided 2026-11-29)

- **Type.** `hcb_` + 43 base64url characters (256 bits). Portal stores only its SHA-256
  (`BridgeCredential.tokenHash`) and the first 12 characters for recognition. Scopes are fixed:
  `stream:read`, `notify:write`, `leases:write`, `routes:write`, `roster:write` (chain roots and revocations;
  the scope was added to live credentials by migration 202612100300).
- **Isolation.** Only `authenticateBridge` accepts it, and only on the connect-bridge endpoints.
  `authenticateRequest` (session cookie or CLI access token), the gateway agent token check and the
  gateway's access tokens (`hsl_…`) all refuse it; the bridge refuses everything else (cookies are
  never read). Covered by `apps/api/test/connect-bridge.integration.ts`.
- **Create.** An administrator, with a recent verification (the existing 5-minute rule; otherwise
  `403 recent_login_required`), calls `POST /api/v1/admin/connect-bridge/credentials`. The token is
  shown once. A second create while one is current answers `409 credential_exists`.
- **Store.** The operator puts it in connect-api's Secret as `HSULAB_PORTAL_BRIDGE_TOKEN`.
- **Operator path (no display).** On the cluster host, create or rotate it straight into the
  Secret `connect-portal-bridge` in `hsulab-production`; the script refuses to write the token to a
  terminal and records the named administrator in the audit log:

  ```bash
  sudo kubectl -n hsulab-production exec deploy/portal -c api -- \
    node apps/api/src/scripts/connect-bridge-credential.ts --actor <admin username> [--rotate <overlap minutes>] |
  sudo kubectl -n hsulab-production create secret generic connect-portal-bridge \
    --from-file=HSULAB_PORTAL_BRIDGE_TOKEN=/dev/stdin --dry-run=client -o yaml | sudo kubectl apply -f -
  ```

  Restart connect-api afterwards so it reads the new value.
- **One active credential.** Rotation, `POST /api/v1/admin/connect-bridge/credentials/rotate`
  `{"overlapMinutes": 0–1440}` (default 60, recent verification), creates a successor; the previous
  one keeps working until the overlap ends (0 ends it now). A credential rotated earlier and still
  in its overlap ends at the next rotation, so at most two are ever valid.
- **Revoke.** `POST /api/v1/admin/connect-bridge/credentials/{id}/revoke` ends it at once (also its
  long poll).
- **List.** `GET /api/v1/admin/connect-bridge/credentials` (never the token or hash).
- **Audit topic** `connect_bridge.*`: `credential_create`, `credential_rotate`, `credential_revoke`,
  and `auth_failed` (at most one row a minute per API process, with `detail.suppressed` counting
  the ones not written).
- **UI.** API only for now (the hsulab CLI can call it with a Portal API token); there is no
  dashboard screen yet.

## Portal bridge wire format

All bridge requests: `Authorization: Bearer hcb_…`. Errors are JSON `{"error": "<code>"}`.
Common answers on every P1–P5 endpoint:

| Status | Meaning | Connect should |
|---|---|---|
| 401 `invalid_bridge_credential` | missing, unknown, revoked or past its overlap | stop and alert; do not retry in a loop |
| 403 `insufficient_scope` | the credential lacks the scope | same |
| 400 `invalid_request` | malformed query or body | drop (it will never succeed) |
| 413 `body_too_large` | body over 2 MiB | split |
| 429 `rate_limited` | a limit below; `Retry-After` header (seconds) and `retryAfter` in the body | wait at least `Retry-After` |
| 503 `connect_bridge_not_configured` | Portal has no `CONNECT_SEALING_KEY` | retry with backoff |
| 5xx | Portal error | retry with backoff |

Limits are counted in Postgres (shared by all API replicas) in fixed windows. Each count is one
atomic statement, so concurrent requests on any replica never pass a limit.

### P1 `GET /api/v1/connect-bridge/stream?generation=<int>&digest=<hex>`

Query: both or neither. `generation=0&digest=` (empty digest) also means "no state".

Answer `200`, `Content-Type: application/json`, gzipped when `Accept-Encoding` allows it:

```json
{
  "kind": "snapshot",
  "generation": 42,
  "digest": "<64 lowercase hex>",
  "keyId": "sha256:<64 hex>",
  "body": "<canonical JSON text>",
  "signature": "<base64url, no padding>"
}
```

- **There are no deltas yet** (`kind` is always `snapshot`); G3 may add `kind: "delta"` later.
- **`body`** is a JSON *string*: the canonical JSON (keys sorted by UTF-16 code units, no
  whitespace, integers and strings only, Portal's `canonicalJson` = the PROTOCOL.md §3.2 subset) of

  ```
  { format: 1, generation, keyId, issuedAt,
    streamKeys:      [{kid, x, notBefore, notAfter, prevKid, endorsement}],
    users:           [{id, username, email, name, picture: null, roles: [roleId…], admin: bool, hasPasskey: bool, passkeyKeyIds: [keyId…], retiredRootKeyId?: keyId, automation: bool, status: "ACTIVE"|"DISABLED"}],
    roles:           [{id, name}],
    revokedSessions: [{sid, exp}],
    machineRoutes:   [{routeId, host, machineId, service, mode: "AUTO"|"DIRECT"|"TUNNEL", lease: "TEMPORARY"|null, revision}] }
  ```

  Arrays are sorted by `id` / `sid` / `routeId`. `issuedAt` is an ISO 8601 string with
  milliseconds (when this copy was signed; one signature is reused for up to 10 s).
  `users` holds ACTIVE and DISABLED accounts (never PENDING); an account that must recover its
  sign-in methods is DISABLED. `roles` in a user are role **IDs**; `roles[].name` is the role's
  label. `admin` is the one administrator rule (`isAdministrator`, lib/administrators.ts): the person
  holds the role with key `admin`, and automation accounts are never administrators. The P6 `admin`
  claim uses the same rule. A DISABLED user gets `admin: false` and no token. Granting or removing a
  role, renaming a role's key, or deleting the role bumps the generation (UserRole and Role triggers).
  The signed administrator roster (`hsulab.admin-roster/1`) was removed on 2026-12-09: there is no
  `adminRoster` field and no roster endpoint.
  `hasPasskey` is true when the person has at least one passkey (a stored PasskeyCredential;
  Portal has no disabled state, removing one deletes it; the same test sign-in and
  re-verification use). Per the 2026-11-30 decision their signing chain is then rooted in a
  passkey; without one, the first CLI key is trusted on first use. Registering or removing a
  passkey bumps the generation (`PasskeyCredential` trigger).
  **Changing the snapshot's content** (a new field or rule) ships with a migration that bumps
  `ConnectDirectoryState.generation`, or Connect keeps the snapshot it has. Missing that bump left
  `passkeyKeyIds` empty in Connect after v0.1.74, so every chain root was refused (fixed 2026-12-02).
  `passkeyKeyIds` (decided 2026-12-01, passkey root proof) lists the person's passkeys that can
  sign for Connect (`passkeyCanSign`: COSE algorithm ES256 `-7` or EdDSA `-8`), each as
  `"sha256:" + hex(SHA-256(COSE public key bytes as stored))` (the same key ID as
  `GET /me/passkeys` and the WebAuthn `keyId` below), sorted, without duplicates; `[]` when none
  (so `hasPasskey` may be true with an empty list: a passkey that only signs in). **Connect
  accepts a chain's `passkeyRoot` only when its key ID is in this list.** Adding, removing or
  reassigning a passkey (and a change of its stored key) bumps the generation (the
  `connect_directory_passkey` trigger: insert, delete, update of `userId` or `publicKey`).
  A removed passkey that is the member's chain root stays in the list, revoked for signing or not
  (`ConnectChainRoot.retiredPublicKey`), so the chain stays bound to the member. `retiredRootKeyId` then names it:
  bound, but not registered, so Connect accepts nothing new it signs. The field is absent while there is none,
  and a new chain root clears the kept key. `hasPasskey` counts registered passkeys only.
  `revokedSessions` are sessions revoked before they expired; `sid` is the Portal session
  ID (the JWT `sid`), `exp` its expiry in Unix seconds. `machineRoutes` holds enabled routes
  attached to a machine; `host` is the full hostname.
- **`streamKeys`** (signed with the rest of the body, so it is the channel daemons learn rotated
  keys from; the unsigned P2 set is only a cache for connect-api): the signing key (`keyId`), an
  upcoming key once it is published (2 h before it signs), and the predecessors reachable through
  endorsements, at most 12 (about a year of 30-day rotations); the walk stops at a key without an
  endorsement. Ordered by `notBefore`, then `kid`.
  - `kid`: `sha256:` + hex SHA-256 of the raw key. `x`: base64url (no padding) of the raw 32-byte
    Ed25519 key.
  - `notBefore`: when the key may start signing (publication + 2 h). `notAfter`: when it stopped
    signing, or `null` while current or upcoming. Both ISO 8601 UTC with milliseconds
    (`2026-12-29T14:00:00.000Z`). A retired key's `notAfter` is never moved later.
  - `prevKid`: the key that endorsed it, or `null`.
  - `endorsement`: base64url Ed25519 signature by `prevKid`'s key over the UTF-8 bytes of
    `JCS({kid, notBefore, prevKid, x})` of the new key, i.e. exactly

    ```
    {"kid":"sha256:<hex>","notBefore":"<ISO>","prevKid":"sha256:<hex>","x":"<base64url>"}
    ```

    The predecessor signs it inside the rotation transaction, when the successor is created, and
    it is stored with the key row. `null` for: the first key (the one that existed before this
    change; daemons pin it on first use), a key created after `CONNECT_SEALING_KEY` changed (the
    old private key cannot be opened), and an **emergency rotation** (`ConnectKeys.rotateNow` with
    `revokePrevious`, for a suspected compromise). After an emergency rotation the old keys leave
    P2 and `streamKeys`, daemons fail closed, and each needs re-pinning. That is intended.
  - Adding, taking over or retiring a STREAM key bumps the generation, so the new list goes out
    at once.
  - **Daemon rule.** Accept a snapshot signed by `keyId` = K only if K is already trusted, or
    `streamKeys` holds a chain from a trusted kid to K in which every link verifies: the entry's
    `kid` equals `sha256(x)`, its `prevKid` is trusted (or verified earlier in the walk), and its
    `endorsement` verifies with that key over the JCS input above. Then verify the snapshot
    signature with K. Trust only what the walk proved; walk at most the entries given (≤ 14).
    Retired private keys are wiped 24 h after they stop signing; the public chain is kept for the
    12 newest retired keys.
- **Signed bytes:** `signature = Ed25519(STREAM key named by keyId, UTF-8 bytes of body)`. Verify
  over `body` exactly as received, then parse it.
- **`digest`** = lowercase hex SHA-256 of the canonical JSON of the content **without**
  `issuedAt` (that is, `body` with `issuedAt` removed and re-canonicalized). It identifies a
  generation's content and is the same on every Portal replica. Store `generation` and `digest`
  from the envelope and send them back.
- **When a snapshot comes:** the caller has no state; its generation differs from Portal's (newer
  data, or an older one after a restore); or the generation is the same and the digest differs
  (sent at once). Otherwise Portal waits up to 25 s for the generation to change, then sends the
  new snapshot or `204` (no body: keep the state and poll again).
- **409 `poll_in_progress`:** another long poll holds this credential (one at a time across
  replicas; a crashed holder frees it after 35 s).
- **Revoked while waiting.** Before signing, Portal checks again that the credential is active
  and still holds the poll: a credential revoked (or past its overlap) during the wait gets
  `401 invalid_bridge_credential`, a poll taken over gets `409 poll_in_progress`, and no snapshot.
- **429:** a snapshot the caller did not need (no state, or the same generation again within a
  minute without a digest mismatch) more than once a minute.
- What bumps the generation: users (status, username, email, display name, MFA recovery, insert,
  delete), role assignments, roles, revoking or deleting a revoked session, expired revocations
  leaving (checked every 10 minutes), the STREAM key changing, and any insert, update of the
  projected columns or delete of an `AppRoute` with a `machineId` before or after the change (so a
  detach or delete shows up as the route missing). Lease renewals do not.

### P2 `GET /api/v1/connect-bridge/stream-keys`

Public. `Cache-Control: public, max-age=3600`, `Content-Type: application/jwk-set+json`:

```json
{"keys":[{"kty":"OKP","crv":"Ed25519","x":"<base64url raw 32 bytes>","kid":"sha256:<hex of SHA-256(raw key)>","alg":"EdDSA","use":"sig"}],"memberKeys":[]}
```

The signing key, an upcoming one (published 2 h before use) and ones retired in the last 24 h,
at most 5. This set is not signed: daemons rely on `streamKeys` in the signed P1 body instead. `kid` follows the PROTOCOL.md key ID convention. Refetch on an unknown `keyId`.

`memberKeys` has the same form: every key of `CONNECT_MEMBER_PUBLIC_KEYS`, whether it signs yet, still signs
or was replaced.

### P3 `POST /api/v1/connect-bridge/notify`

```json
{"events":[{
  "id": "<1–200 of [A-Za-z0-9:._-]>",
  "topic": "connect.access_request",
  "recipient": "<Portal user UUID>",
  "data": { … },
  "actions": [{"id":"deny","method":"POST","url":"https://connect.hsulab.net/api/v1/requests/<requestId>/deny","token":"<one-time token>"}]
}]}
```

Limits: ≤ 1 request per 10 s, 1–200 events per request (more: `400 too_many_events`), ≤ 2,000
events per hour. A request over a limit gets 429 and nothing is written or counted.

Answer `200`:

```json
{"accepted":[ids], "duplicates":[ids], "dropped":[{"id","reason"}], "ignoredActions":[ids]}
```

`reason` ∈ `invalid_event` (bad ID or data), `unknown_topic`, `unknown_recipient`,
`inactive_recipient` (not ACTIVE, or MFA recovery pending), `muted` (every channel off for that
person). A 200 is final for every event in it: do not resend dropped ones. Event IDs are
idempotent for 24 h (and while the notification exists): a repeat is listed in `duplicates`.

Topics (category 「HsuLab Connect」: inbox, email and push on by default, each switchable by the
person; Portal's defaults are per category, not per topic). `data` members beyond these are
ignored, except for `connect.grant_added`, `connect.chain_created` and `connect.chain_reset`, which reject them
(`invalid_event`). Email can be forced only per category (`required`, as the 「安全」 category
does); topics cannot force a channel on their own, so `connect.chain_created` follows the
「HsuLab Connect」 switches:

| Topic | `data` | Subject, actor, link |
|---|---|---|
| `connect.access_request` | `requestId`, `machineId` (UUIDs), `machineName` (DNS label), `requesterUserId`, `permissions` (1–3 of `VIEW`/`FORWARD`/`SSH`), `sshAccounts?` (≤ 10 POSIX names), `durationSec` (60 s–366 d, or `null` = permanent), `reason?` (≤ 280), `expiresAt` (RFC 3339) | actor = requester; `/connect/requests/<requestId>` |
| `connect.access_decided` | `requestId`, `machineId`, `machineName?`, `status` (`APPROVED`/`DENIED`/`EXPIRED`/`CANCELLED`), `deciderUserId?`, `until?` (RFC 3339 or null) | actor = decider; `/connect/requests/<requestId>` |
| `connect.access_expiring` | `grantId`, `machineId`, `machineName?`, `expiresAt` | `/connect/m/<machineName>` or `/connect/shared` |
| `connect.grant_ended` | `grantId`, `machineId`, `machineName?`, `by?` (`revoke`/`expire`/`end`) or `reason?` (`revoked`/`expired`) | `/connect/shared` |
| `connect.grant_added` | **strict** (no other members): `machineId`, `machineName` (DNS label), `granteeName` (1–120), `permissions` (1–3), `sshAccounts` (≤ 10 POSIX names, required, may be empty), `until` (RFC 3339 or `null` = permanent), `fingerprint` (≤ 120, 1–16 words or groups of `[A-Za-z0-9]` separated by a space or `-`, as the native notice shows it) | recipient = the machine owner; subject `connect_machine`; one push per grant (tag includes the fingerprint); no action button; `/connect/m/<machineName>/access` |
| `connect.chain_created` | **strict**: `chainRootKeyId` (`sha256:` + 64 lowercase hex), `deviceLabel` (1–80, no control characters), `method` (`passkey` or `first_use`) | recipient = the person whose chain it is, and only them (an event names exactly one recipient; anything else in `recipient` makes the batch 400); subject `connect_chain`; no action button; `/security/signing`. A security notice; push and email are on by default but, like every Connect topic, can be switched off (see below) |
| `connect.chain_reset` | **strict**: `chainRootKeyId` (`sha256:` + 64 lowercase hex, or `null`), `reason` (`reset` or `emptied`) | recipient = that person only, as for `chain_created`; subject `connect_chain` (`none` when the root is null); no action button; `/security/signing`; 「你的簽名裝置已重設」. Clears `User.connectChainCreatedAt` (see D6 below). Push and email on by default |
| `connect.automation_signed` | **strict**: `documentKind` (≤ 80), `deviceLabel` (≤ 80), `machineName` (optional, ≤ 120) | recipient = the signing automation test account (`automation: true` in P1; any other recipient is dropped as `unknown_recipient`). Every event is one audit row `connect.automation_signed`; administrators get one `membership.automation_signed` per account per clock hour whose `count` rises in place. No action button |
| `connect.machine_offline` | `machineId`, `machineName`, `since` | `/connect/m/<machineName>` |

**Push actions (D4), implemented.** Only `connect.access_request` may carry `actions`, and only one:
`id: "deny"`, `method: "POST"`, `url` exactly `<CONNECT_AUDIENCE>/api/v1/requests/<data.requestId>/deny`,
`token` 16–2048 of `[A-Za-z0-9._~-]`, while `data.expiresAt` is in the future. Anything else is
ignored (the notification is kept without that button; its ID is in `ignoredActions`). Portal
keeps the token sealed until the push is delivered (at most until the request expires, never more
than 24 h), then deletes it; it is never in the inbox, email or logs. The push shows two buttons:
「核准」 opens `/connect/requests/<id>` (approval needs a signature) and 「拒絕」 makes the service
worker `POST` the URL with body `{"actionToken": "<token>"}`, `credentials: "omit"`, no referrer,
no redirects. The service worker accepts only
`https://connect.hsulab.net/api/v1/requests/<uuid>/deny`. On a non-2xx answer it opens the page.

### P4 `POST /api/v1/connect-bridge/leases/renew`

Request `{"routeIds": [UUID, … ≤ 1000]}` (an empty list is allowed). One request per 60 s (429).
Answer `200 {"renewed":[ids], "ignored":[ids], "expiresAt":"<ISO>"}`. Only TEMPORARY routes whose
lease has not run out are extended, to now + 120 s (`lastSeenAt` = now). Others (SERVICE,
unleased, expired, unknown) are listed in `ignored` and never touched.

### P5 `POST /api/v1/connect-bridge/machine-events`

One event per request (429 over a limit). Two budgets: `machine.services_changed`, 1,000 per
minute (so a resync of every machine fits); every other type, 60 per minute in total. Bodies (no
other members):

```json
{"type":"machine.addresses_changed","machineId":"<uuid>","services":[{"service":"jupyter","directCandidate":"10.70.0.20:8888"},{"service":"ssh","directCandidate":null}]}
{"type":"machine.removed","machineId":"<uuid>"}
{"type":"service.removed","machineId":"<uuid>","service":"jupyter"}
{"type":"machine.services_changed","machineId":"<uuid>","policyVersion":7,"ownerUserId":"<uuid>","services":[{"name":"jupyter","publicRoute":true},{"name":"ssh","publicRoute":false}]}
```

`machine.services_changed` (D12) carries the machine's **full** current service set from its
newest signature-verified policy: `policyVersion` a positive integer, `services` ≤ 64 entries,
each `{name, publicRoute}` exactly (no other members), `name` a DNS label, unique within the
set (an empty list is allowed). Connect sends it whenever an accepted policy changes the set or a
flag, and for every machine on resync. `ownerUserId` (optional until Connect sends it; decided
2026-12-01) is the Portal user UUID of the machine's owner; it is stored with the set (absent:
stored as unknown) and decides who may attach routes (D12 below).

`directCandidate` is `ip:port` or `[ipv6]:port`, or null when the service has no direct path;
`services` ≤ 64; service names are DNS labels.

| Status | Body | Meaning |
|---|---|---|
| 422 | `{"error":"invalid_direct_candidate","code":"invalid_candidate"\|"not_ip"\|"blocked_target"\|"network_not_approved","service":"…"}` | a candidate failed the route-upstream rules (`targetProblem` with the approved networks and blocked ranges). Nothing changed; drop the event. |
| 200 | `{"routes": n}` | applied through RouteChangeService (`source=MACHINE`); `n` = routes changed or deleted (for `machine.services_changed`: attached routes that started or stopped being served) |
| 200 | `{"ignored": "stale"}` | `machine.services_changed` with a `policyVersion` lower than the one stored for that machine, or for a machine already removed; nothing was written. An equal version is applied again (resync). |
| 400 | `invalid_request` | unknown type or malformed; drop |

Applying (S2R): `machine.addresses_changed` sets `AppRoute.machineDirectCandidate` on the routes of
each listed service (services not listed are left alone; the same value again changes nothing, so
`n` is 0); `machine.removed` and `service.removed` delete the attached routes through the normal
delete (`app_route.delete` audit with `source: "MACHINE"` and `reason`, the Portal entry goes with
the route, the configuration is compiled; deleting is never refused). Events for one machine that
arrive within 250 ms (per API process) are applied together in one transaction; consecutive
address changes merge (newest candidate per service), and every request in the batch gets the
same `n`. The old 501 answer is gone.

`machine.services_changed` is applied at once (not batched), in one transaction per machine:
the stored set (`ConnectMachinePolicy` + `ConnectMachineService`) is replaced as a whole, and the
gateway configuration is compiled right after the commit. A route attached to a service that is
not (or no longer) in the set or has `publicRoute: false` is **kept** but left out of the signed
configuration (`status: waiting_machine`, sync status `service_not_public`), and goes live by
itself when a later set allows it (audit `app_route.machine_service` with `live`).

2026-12-07: attaching no longer waits for that set. A route to a service that is not public yet,
or to a machine Portal has no set for, is saved as `waiting_machine` (`hsulab expose --via
connect` creates it once and waits for it to go live). The owner rule is decided at once for a
known machine (`machine_owner_required`); for an unknown machine a member's route records
`machineClaimedBy` and goes live only when Connect names that member the owner (otherwise it keeps
waiting with `machine_owner_required`). A removed machine is refused (`service_not_public`).
Temporary routes still expire two minutes after the CLI's heartbeats stop; permanent ones keep
waiting and show it. `service.removed` still
deletes the routes (and that service's stored row); `machine.removed` deletes the routes and the
machine's stored services, and keeps a tombstone (`ConnectMachinePolicy.removedAt` with the last
`policyVersion`, also for a machine Portal never had a set for). Connect never reuses a machine
ID, so every later `services_changed` for it is `stale`: a set delayed behind the removal cannot
bring the machine back.

**Ordering.** Per API process, a machine's changes are applied one at a time in arrival order. A
`machine.services_changed` first applies the machine's pending 250 ms batch (cut short), then
the set.

### Removed: the administrator roster (2026-12-09)

The signed roster, its bridge push (formerly P9), its verifier, its tables and the browser's second
delivery path are gone. Administrators are the `admin` role again, changed through the user screens
with a recent identity check. Chain roots and device-key revocations still arrive on scope
`roster:write` (their bridge routes keep the scope name). Each entry is judged by itself: the answer names the
refused ones, and the others are stored.

### P8 `POST /api/v1/connect-bridge/machine-changes`

Added 2026-12-06 (Connect PROTOCOL.md 6.2): open pages update when a machine changes instead of
polling. Code: `features/connect-bridge/machine-changes.ts`. Scope `notify:write` (telling people
something), so the existing credential works; 120 requests a minute (Connect sends at most one a
second, every pending machine merged into it).

```json
{"changes":[{"machineId":"<uuid>","kinds":["state","policy"],"userIds":["<uuid>"],"roleIds":["<uuid>"]}]}
```

- `changes` 1–200; each exactly these members; `kinds` from `state`, `policy`, `services`,
  `access`, `requests`, `accounts`, `removed`; `userIds` ≤ 1,000 and `roleIds` ≤ 100 Portal IDs.
- Each change becomes one realtime event `connect` `{machineId, kinds}` (docs/REALTIME.md) for
  `userIds`, the roles named (unknown IDs are dropped) and the administrators (the P6 `admin`
  rule), all in one insert. Nothing else is stored.
- **Authorization.** Connect owns who may see a machine and names them: the owner and active
  `VIEW` grantees, and separately (only `access`, `requests`, `removed`) a former grantee, a
  requester or the owner of a removed machine. The event carries no machine data; the page
  refetches through the Connect API, which checks access on its own, so a wrong audience can at
  most cause a refetch that answers 404.
- `200 {"published": n}`; 400 `invalid_request`; 429 with `Retry-After`; 401/403/503 as above.

### P6 `POST /api/v1/me/connect-token`

Request `{"resource":"https://connect.hsulab.net"}`; any other resource is `400 invalid_target`.
Who may ask: the dashboard with its session cookie (a same-origin POST; Portal's `Origin` check
refuses cross-site requests, `403 invalid_origin`), or the CLI with its Portal API access token
(`Authorization: Bearer`), which it keeps fresh with its existing OAuth refresh. Disabled, pending
or MFA-restricted accounts, recovery sessions and revoked sessions get 401/403 and no token.
30 per minute per session (429).

Answer `200`, `Cache-Control: no-store`:

```json
{"access_token":"<JWS>","token_type":"Bearer","expires_in":300,"expires_at":"<ISO>","resource":"https://connect.hsulab.net"}
```

JWT header `{"alg":"ES256","kid":"<RFC 7638 thumbprint>","typ":"JWT"}`. Claims, exactly these:
`iss` (the Portal origin, `https://portal.hsulab.net`), `aud` (the resource, a string), `sub` (user
UUID), `username`, `roles` (role **keys**, sorted), `admin` (has the `admin` role at issuance),
`sid` (the Portal session UUID: the browser session, or the CLI's own session), `auth_time`,
`amr`, `iat`, `exp` (`exp − iat = 300`). No `nbf`, no `jti`.

`amr` (2026-12-09, strong session) is a one-element array naming the factor behind `auth_time`:
`passkey`, `totp`, `oauth_2fa` (GitHub/Discord with two-factor on), `oauth`, `email`, `recovery`,
`device` (approved on another signed-in device) or `automation_key`. A CLI session carries the factor
of the browser session that approved it. Strong factors are `passkey`, `totp`, `oauth_2fa` and
`device`; Connect decides which of them its own high-risk actions accept. Connect must accept the
claim before a Portal with it is deployed (its token parser refuses unknown members).

`auth_time` (Unix seconds, floored) is that session's `verifiedAt`, the same value Portal's
ten-minute recent-verification rule reads. It moves only with a real verification:

- **Dashboard (cookie session):** set at sign-in, and moved to "now" by 確認是你本人 (passkey,
  or email code plus the authenticator when one is enabled). Issuing another token does not
  change it.
- **CLI (Portal API access token):** the CLI's own session, created when the code was redeemed,
  carries the `verifiedAt` of the browser sign-in that approved it (for `hsulab auth login` with
  `max_age=0`, a verification at most 5 minutes before the approval). OAuth refresh issues new
  access tokens bound to the same session and never moves it; re-verifying in the browser does
  not move it either. A fresher value needs a new CLI sign-in.

Connect may use it for sensitive operations, e.g. `POST /device-keys/reset` only while
`now − auth_time < 300`. Signed with Portal's TOKEN key, never the gateway's keys.

### P7 `GET /.well-known/connect-token-keys.json`

Public. `Cache-Control: public, max-age=3600`, `Access-Control-Allow-Origin: *`,
`Content-Type: application/jwk-set+json`:

```json
{"keys":[{"kty":"EC","crv":"P-256","x":"…","y":"…","kid":"<thumbprint>","alg":"ES256","use":"sig"}]}
```

Same rotation as P2: a successor is published 2 h before it signs; retired keys stay 24 h.

## Device links on the CLI confirm page (D6)

`hsulab auth login` may add `connect_link=<base64url of the canonical hsulab.device-link/1 payload>`
to its authorization request. The payload must be canonical, `chainSeq ≥ 1`, `userId` = the
signed-in person, `newKey` an Ed25519 key whose `keyId` matches, with its `noiseKey`, and no other
members. The confirm page then shows the new key's label and fingerprint (the first 16 hex digits
of its key ID) and 「核准並加入簽名裝置」 next to 「只登入」. The button asks one of this account's
passkeys for an assertion over `challenge = base64url(SHA-256(payload bytes))`, RP ID
`portal.hsulab.net`, `userVerification: "required"`. Portal verifies it (challenge, origin
`https://portal.hsulab.net`, RP ID, UP and UV, not cross-origin, this account's passkey) before
it approves the sign-in. The passkey must also pass `passkeyCanSign` on the server (ES256 or
EdDSA), whichever credential the page offered. A `connect_link` that is link 1 of a new chain
(`chainSeq` 1, `prevHash ""`) follows the `connect_key` rule: while `User.connectChainCreatedAt`
is set, it is not offered (the page explains a chain exists; a plain sign-in). On the code redemption, the token response carries

```json
"hsulab_device_link": {"payload":"<the same base64url>","signature":{"type":"webauthn","keyId":"sha256:<hex of the COSE key>","authenticatorData":"…","clientDataJSON":"…","signature":"…"}}
```

and the CLI posts `{payload, signatures: [signature]}` to Connect `POST /device-keys`. Portal keeps
nothing after that. A loopback development Portal uses its own host and page origin; other hosts
(staging) do not offer the button. The device-code flow (`--device`) does not offer it.

### Starting an empty chain: `connect_key`

Before sign-in the CLI knows neither the user nor whether a chain exists, so it cannot build a
link. It sends its new key instead:

```
connect_key = base64url( JCS({"label": "<1–80 printable>", "noiseKey": "<b64url 32-byte X25519>", "publicKey": "<b64url 32-byte raw Ed25519>"}) )
```

- Exactly these three members, canonical JCS bytes, unpadded base64url (≤ 512 characters), both
  keys exactly 32 bytes (43 characters), the label under the device-link label rule (no control,
  format or separator characters). Anything else is ignored: a plain sign-in.
- `keyId = "sha256:" + hex(SHA-256(raw Ed25519 key))`.
- `connect_link` wins when both are sent. Only the browser (loopback) flow; `--device` is
  unchanged.
- After sign-in, Portal offers a link **only** when the person has at least one passkey **and**
  `User.connectChainCreatedAt` is null (no chain known). It builds link 1 of a new chain:

  ```
  {"chainSeq":1,"label":L,"newKey":{"keyId":K,"label":L,"publicKey":P,"type":"ed25519"},"noiseKey":N,"prevHash":"","type":"hsulab.device-link/1","userId":U}
  ```

  (canonical JCS, keys sorted) and offers it exactly like a `connect_link` offer: 「核准並加入簽名
  裝置」 primary, one assertion with user verification. In every other case (a chain is known, no
  passkey, another host) the page is a plain sign-in with nothing extra and the token response has
  no `hsulab_device_link`.
- Approved, the token response carries the link plus the passkey that becomes the chain's root
  (PROTOCOL §12.1a):

  ```json
  "hsulab_device_link": {
    "payload": "<base64url of the link 1 bytes above>",
    "signature": {"type":"webauthn","keyId":"sha256:<hex of the COSE key>","authenticatorData":"…","clientDataJSON":"…","signature":"…"},
    "passkeyRoot": {"credentialId":"<base64url, as stored>","publicKey":"<base64url COSE key, as stored>"}
  }
  ```

  The CLI posts `POST /api/v1/device-keys {passkeyRoot, link: {payload, signatures: [signature]}}`
  to Connect. `passkeyRoot` appears whenever the signed link is link 1 with `prevHash ""` (also
  for a CLI-built `connect_link` of that form).

**"Has a chain" (`User.connectChainCreatedAt`).** Set when the P3 intake accepts
`connect.chain_created` for that recipient (the earliest time is kept while set), cleared by
`connect.chain_reset`. It is applied whatever happens to the notice (an inactive account, every
channel switched off, retention pruning the notification later). P3 carries no event time, so
events apply in arrival order: within a batch in array order, across batches in request order;
a later `chain_created` sets it again, a later reset clears it. Only a known recipient with valid
data changes it.

## Passkeys for the signing chain

`GET /api/v1/me/passkeys` (the signed-in person's own passkeys only) includes, per item,
`credentialId` (the WebAuthn credential ID, base64url, as stored) and `publicKey` (the COSE_Key
bytes exactly as stored, base64url). `sha256:` + hex SHA-256 of the decoded `publicKey` is the key
ID the signing chain uses for that passkey (PROTOCOL.md §2).

`POST /api/v1/me/passkeys/{id}/chain-link` `{payload}` signs the device link that adds this Passkey to
the caller's own chain (PROTOCOL.md 12.36). `payload` is Connect's link draft, unchanged. It must be
canonical, name the caller, add exactly this Passkey and do nothing else (`400 invalid_chain_link`). It
follows any entry, an implicit root included (`chainSeq` 1 with an empty `prevHash`), and never starts a chain.
The answer `{"signature": {"type": "portal", "keyId", "signature"}}` goes into the envelope's
`signatures` for Connect's `POST /device-keys`. Whoever may add a Passkey now may call it, from a browser
session only; each signature is in the audit log (`passkey.chain_link`). Without a member key it answers
`503 member_key_not_configured`, and a device that already signs approves the Passkey instead.

`POST /api/v1/me/passkeys/{id}/revoke` ends the Passkey's sign-in at once and is never refused because it signs
(PROTOCOL.md 12.35, rule 5). From then on Connect accepts nothing new it signs, and Portal attests no signer proof
made by it. What it signed before stands until it is revoked in Connect, before or after the removal. A public key registered to one account cannot be registered to another
(`409 passkey_already_registered`).


## Machine routes (S2R)

A route points either at an IP upstream or at a service on a Connect machine (exactly one; the
database check `AppRoute_target_check`). API: `upstream: null` plus
`machine: {machineId, service, mode: "AUTO"|"DIRECT"|"TUNNEL"}`; route views add
`machine.directCandidate`. Choosing one target in a PATCH clears the other.

- **Signed config (format 2):** `upstream: {kind: "machine", machineId, service, mode:
  "auto"|"direct"|"tunnel", directCandidate?}`. Portal leaves out a candidate that no longer
  passes `targetProblem` with the approved networks and blocks (the route keeps working through
  the relay). Old agents (format 1, `/config`) never get machine routes. Address upstreams keep
  `kind: "address"` and the unchanged `targetProblem`.
- **Agent:** the relay is the agent setting `GATEWAY_RELAY_URL` only. Unset: routes that need the
  relay (`tunnel`, `auto`, `direct` without a usable candidate) are quarantined with
  `relay_not_configured`. The agent re-checks the candidate against the signed networks and its
  own blocks; on failure the route is served through the relay and reported as
  `direct_unavailable` (not quarantined). Rendering: `auto` = Traefik `failover` (direct with a
  health check on `/` every 10 s, timeout 3 s; fallback the relay), `tunnel` = relay, `direct` = the
  candidate. Routes through the relay get `X-HsuLab-Route: <routeId>` from a `headers` middleware
  after the access check; a visitor's copy is removed by forwardAuth (`IDENTITY_HEADERS`).
- **D12:** attaching (create, or a PATCH/revert that changes machine or service) is allowed only
  when the stored set from `machine.services_changed` has the service with `publicRoute: true`;
  an unknown machine or service is refused like a false flag, with `400 service_not_public`
  (「這個服務還沒在機器政策開放公開路由」). It is also allowed only to the machine's owner
  (`ownerUserId` from that event) or an administrator (decided 2026-12-01); while the owner is
  unknown, administrators only. Others get `400 machine_owner_required`
  (「只有機器擁有者或管理員可以把路由接到這台機器」). A mode change on the same service is not
  a new attachment. The compiler applies the same rule when signing (see P5). hsulabd and the relay
  enforce the signed flag regardless.
- **Leases:** persistent machine routes (no lease, or `SERVICE`) never expire; only `TEMPORARY`
  routes do, renewed by P4. `POST /admin/app-routes/{id}/heartbeat` stays for the released CLI
  (it still sends it) until the CLI's S8 change ships.

## Login-bound browser signing (2026-12-03)

hsulab-connect PROTOCOL.md §12.3 (approved). Portal's part is small on purpose: it never vouches for a signing key.

- **Sign-in and re-check.** `POST /api/v1/auth/passkey/verify` and `POST /api/v1/me/reauth/passkey/verify` accept an
  optional `sessionKey`: base64url of the canonical `hsulab.session-key/1` bytes. Its `nonce` must be the challenge
  Portal issued for that `challengeId`; the WebAuthn expected challenge is then `base64url(SHA-256(sessionKey bytes))`.
  Portal checks the document's shape and times and that the Passkey can sign, stores nothing new and returns nothing
  new. The browser keeps the assertion and registers it with Connect (`POST /session-keys`), which verifies the
  Passkey's signature itself.
- **P3 topics.** `connect.session_signed` (security, always on, push: every signature by a browser key) and
  `connect.signing_request` (push to the person's other devices, opening `/connect/approve/<id>`; `excludeSid` keeps
  it off the asking session).
- **CLI sign-in from an app.** A device authorization with `login_hint` returns `hsulab_match` (two digits) and
  pushes `cli.login_request` to that account's signed-in devices. `/device` then shows three numbers; only the one the
  terminal shows approves, a wrong one denies the code. Unknown accounts get the same response and no push.


## Automation test accounts (2026-12-04)

An administrator creates one (成員 › 新增 › 自動化測試帳號) with the public half of an Ed25519 key
made by `hsulab automation keygen`; it signs in only through the CLI's
`urn:hsulab:params:oauth:grant-type:automation-key` grant (challenge from
`POST /api/v1/cli/automation/challenge`, a signed `hsulab.automation-login/1` document), never
with a cookie, Passkey, Email code or external identity. Its session lasts 12 hours and its
verification time is the sign-in, so Connect's ten-minute `auth_time` gate is met by signing in
again; Portal's own 確認是你本人 never accepts a key sign-in. P1 carries `users[].automation: true`
(with `hasPasskey: false`), so its chain starts at the CLI key (first use). Connect reports each
document it signs (`connect.automation_signed`) and revokes its chain keys when the account
leaves ACTIVE; `POST /api/v1/admin/automation-accounts/{id}/revoke` does that in one step. Its
address `<username>@automation.invalid` is reserved and no mail path sends to it.

### Connect 2 preview — signing key proof

Connect API calls `POST /api/v1/connect-bridge/mesh-signer` with the existing
`roster:write` credential. The request supplies userId, rootKeyId, keyId and
a chain that introduces that key, up to the full chain. Portal checks the root,
current account state, signatures and revocations. The signing key must be live,
and a Passkey registered. The root only names the chain: it may be revoked,
removed from Portal, or both. A link signed by a revoked key counts below its
`chainSeq` when the chain replays through its `headHash`. Only the signed ten-minute
`hsulab.mesh-signer/1` key binding goes to another owner. It contains no
chain links, machine names, SSH accounts or port permissions. Never log
request bodies. The receiver still verifies the machine card and enforces
local grants.

### Connect 2 preview — service identity

Set distinct Ed25519 public keys in `CONNECT_GATEWAY_PUBLIC_KEY` and
`CONNECT_TERMINAL_PUBLIC_KEY` (raw 32 bytes, unpadded base64url). Keep
each private key in its own service. The authenticated bridge accepts only
`{kind:"gateway"}` or `{kind:"web-terminal"}` at
`POST /api/v1/connect-bridge/mesh-edge`. It uses the same STREAM proof
envelope and ten-minute lifetime as mesh-signer, with a separate signed
type `hsulab.mesh-edge/1`, kind and publicKey. An absent key disables that
service. Reusing a key disables both. Rotation changes the deployment
configuration, leaving owner grants intact. An existing proof can remain
valid until expiry. No service identity grants SSH login by itself.

### Connect 2 preview — LAB approvals

`POST /api/v1/connect-bridge/mesh-approval` uses `roster:write`. Connect
validates the private policy, including machine ID, version and lease, before
submitting its digest with the signed commitment and signer chain. Portal
checks current administrator status, Passkey root, revocations and the
signature, including on retries. The original machine/version record is
append-only. A conflicting digest returns 409. Save the original signed
request across retries if the Connect transaction fails after acceptance.

Omit `approval` to request a fresh ten-minute STREAM proof of the recorded
machine ID, version, policy hash and original signer identity and public key.
A role change prevents new approvals while preserving existing shares.
The daemon must check the digest and the signed policy's machine and version
against this proof. Portal stores the commitment and signature without
storing the policy, account list, grants or signer chain. This endpoint
does not change the P1 directory snapshot.

### Connect 2 preview — LAB group approvals

`POST /api/v1/connect-bridge/mesh-group-approval` requires `roster:write`.
Send `groupId`, `version` and `groupHash` with the same administrator proof
as a LAB machine approval. The administrator signs the JCS encoding of
`{type:"hsulab.mesh-group-commitment/1",groupId,version,prevHash?,nameHash,membersRoot}`.
`groupHash` is its SHA-256 digest encoded as unpadded base64url. Version 1
omits `prevHash`. Each subsequent version must increase by one and include
the previous `groupHash`. Portal stores the commitment and signer evidence
without receiving group names, member lists or salts.

Omit `approval` to renew only the latest recorded version. The ten-minute
STREAM proof uses `hsulab.mesh-group-approval/1` and includes the group ID,
version, group hash, original signer identity and public key. The current
version remains renewable after the signer leaves. Signed retries still
require an active administrator. Stale versions, gaps and forks return 409.
The append-only history is separate from the P1 directory snapshot.

### Terminal re-verification

Before reusing a cached browser signing key, the terminal checks the live session keys returned by Connect for the current sign-in. If the cached key was revoked or belongs to another session, a successful Passkey re-check binds a fresh browser key without changing the previous key. The current sign-in can open other authorized terminals during the same ten-minute window. Each terminal still needs its own key, grant and SSH certificate. One-off signatures remain available when a browser cannot store a delegation. The terminal prepares its signed document at signing time and refreshes old Portal challenges before verification. The server still enforces the original freshness windows.

### 網路地圖

所有登入成員可開啟「HsuLab Connect → 網路」，查看個人與實驗室機器的名稱、歸屬、Mesh 位址、連入來源和開放範圍。箭頭指向接受連線的機器。只讀授權不產生連線箭頭。接收端會再檢查實際權限和閒置期限。查看地圖不會取得 SSH 帳號、簽署權或機器管理權。

兩台機器可以各自決定連入規則。個人機器擁有者和有簽署權的實驗室管理員可從機器的「設定 → Mesh 連入規則」檢查整份變更並用 Passkey 確認。所有 TCP、UDP 連接埠及 ping 不會取代 SSH 登入授權。網址閘道、網頁終端機與機器間的直接存取分開設定。

網路頁可見時才訂閱即時資料。每個端點回報最近一次成功送出封包的路徑、每秒傳輸量及目前鏈路的累計加密位元組，含 WireGuard 交握。兩個方向的路徑可能不同。沒有回報時不推測路徑。離線或沒有觀看者時不保留即時串流，也不把這些資料加入使用量歷史。
