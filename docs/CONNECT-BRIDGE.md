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
| P9 | `POST /api/v1/connect-bridge/admin-roster` | connect-api, scope `roster:write` |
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
- `CONNECT_AUDIENCE` (default `https://connect.hsulab.net`). The Connect origin: the only allowed
  P6 `resource`, the JWT `aud`, and the origin of the only push action target.

Connect (connect-api):

- `HSULAB_PORTAL_BRIDGE_TOKEN`: the bridge credential, from a Kubernetes Secret.
- Portal's internal origin for P1–P5, and `https://portal.hsulab.net` for P2/P7 and as JWT `iss`.

## Bridge credential lifecycle (decided 2026-11-29)

- **Type.** `hcb_` + 43 base64url characters (256 bits). Portal stores only its SHA-256
  (`BridgeCredential.tokenHash`) and the first 12 characters for recognition. Scopes are fixed:
  `stream:read`, `notify:write`, `leases:write`, `routes:write`, `roster:write` (P9; added to live
  credentials by migration 202612100300, so Connect needs no rotation).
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
| 413 `body_too_large` | body over 512 KiB | split |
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
    users:           [{id, username, email, name, picture: null, roles: [roleId…], admin: bool, hasPasskey: bool, passkeyKeyIds: [keyId…], automation: bool, status: "ACTIVE"|"DISABLED"}],
    roles:           [{id, name}],
    revokedSessions: [{sid, exp}],
    machineRoutes:   [{routeId, host, machineId, service, mode: "AUTO"|"DIRECT"|"TUNNEL", lease: "TEMPORARY"|null, revision}],
    adminRoster:     [envelope…] }   // hsulab.admin-roster/1, every version Portal has, ascending; [] before the genesis
  ```

  Arrays are sorted by `id` / `sid` / `routeId`. `issuedAt` is an ISO 8601 string with
  milliseconds (when this copy was signed; one signature is reused for up to 10 s).
  `users` holds ACTIVE and DISABLED accounts (never PENDING); an account that must recover its
  sign-in methods is DISABLED. `roles` in a user are role **IDs**; `roles[].name` is the role's
  label. `admin` is the one administrator rule (`isAdministrator`, lib/admin-roster.ts), read from the
  process's roster state: `legacy` while `ADMIN_ROSTER_GENESIS` (lib/admin-roster-genesis.ts) is
  empty, the person holds the role with key `admin`; once the genesis is set, `verified` means the
  person is named in the latest version of a chain that verifies from that genesis, is an ACTIVE
  PERSON account, and stored `admin` rows are ignored; `failed` (a stored chain does not verify, or
  there is none) means nobody is an administrator. A process that has not loaded the state throws
  rather than falling back to role rows. Automation accounts are never administrators. The
  P6 `admin` claim uses the same rule. A DISABLED user gets `admin: false` and no token. Granting or
  removing a role, renaming a role's key, or deleting the role bumps the generation (UserRole and
  Role triggers); a roster version bumps it in the transaction that stores it.
  `adminRoster` is the complete chain, ascending, as stored: Connect verifies every signature and
  pins the genesis hash in its release; Portal verifies the same chain itself (below).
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
{"keys":[{"kty":"OKP","crv":"Ed25519","x":"<base64url raw 32 bytes>","kid":"sha256:<hex of SHA-256(raw key)>","alg":"EdDSA","use":"sig"}]}
```

The signing key, an upcoming one (published 2 h before use) and ones retired in the last 24 h,
at most 5. This set is not signed: daemons rely on `streamKeys` in the signed P1 body instead. `kid` follows the PROTOCOL.md key ID convention. Refetch on an unknown `keyId`.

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

### P9 `POST /api/v1/connect-bridge/admin-roster`

Added 2026-12-09 (the signed administrator roster, `hsulab.admin-roster/1`). Code:
`features/connect-bridge/admin-roster.ts`. Scope `roster:write`. Connect pushes every version it
has verified, ascending and idempotently, from the genesis on. Each version is the envelope exactly
as Connect received it, `{payload, signatures, chains?}`; the payload is base64url of the roster
document (`{type, version, prevHash, admins:[{userId, chainRootKeyId}], issuedAt}`, admins sorted by
`userId`, at most 64).

```json
{"versions":[{"payload":"<base64url>","signatures":[{"type":"webauthn","keyId":"sha256:…", …}]}]}
```

- Portal decodes each payload strictly and computes its hash, `base64url(SHA-256(payload bytes))`,
  which the next version names as `prevHash` (the genesis has `prevHash` ""). It checks the
  structure, that versions are contiguous from 1, that each `prevHash` continues the stored chain,
  and that `issuedAt` does not go back.
- **It verifies the whole chain, stored and new, before it stores anything.** The protocol's
  verifier (hsulab-connect-protocol `cmd/rosterverify` at `apps/api/rosterverify.version`, built as
  WASI into `apps/api/wasm`, protocol v0.9.0) replays the signatures, passkey chain proofs and the
  `revokedSigners` each version carries. The roster is self-contained: the push is `{versions}` only,
  and the verifier's request is exactly `{genesisHash, versions, rpId, origins}`. A chain that does
  not verify, or does not start at `ADMIN_ROSTER_GENESIS` when that is set, answers 409
  `roster_chain_invalid`. A verifier that cannot run answers 503 `roster_verifier_unavailable`.
  Both change nothing.
- On load, every replica verifies the stored chain with the same verifier (on each roster
  notification and every 30 s). A stored chain that fails gives no administrators, and it is logged.
- Anti-rollback (migration `202612100500_admin_roster_anti_rollback`). `AdminRosterVersion` is
  append-only at the database level: triggers refuse UPDATE, DELETE and TRUNCATE. `AdminRosterWatermark`
  (singleton) keeps the highest accepted version and its hash; it moves only up, in the transaction that
  stores accepted versions (a trigger refuses a lower version, the same version with another hash, and
  DELETE). A stored chain shorter than the watermark, or one whose hash at the watermark's version
  differs, is a rollback: the state is `failed` with reason `rollback`, logged as an ERROR, and nobody
  is an administrator until it is repaired. A longer valid chain from Connect is stored and wins, and
  the watermark moves to its head.
- A second path (review H3): `POST /api/v1/admin/admin-roster/versions` takes one signed envelope from an
  administrator of the current verified roster (session, as the other admin routes). It is stored only
  if the whole chain verifies and it is exactly the next version; the same version again is a no-op; a
  different one answers 409. Before the genesis is pinned in this release, only a legacy administrator
  (the `admin` role) may submit, from the browser; the bridge (P9) answers 409 `roster_not_pinned` until
  the pin (H-2). A version that needs more signatures (protocol v0.10.0 threshold) answers 409
  `roster_threshold_unmet` and is not stored.
- A version already stored with the same hash is accepted again and not stored twice. A stored
  version is never changed or deleted.
- A batch that conflicts with what Portal stores changes nothing and answers 409 with one of
  `roster_version_conflict` (the same version with other content), `roster_chain_conflict` (a
  `prevHash` that does not continue the chain), `roster_version_gap` (a missing earlier version;
  send from the genesis) or `roster_issued_before_previous`. Each refusal is logged and written to
  the audit trail (`admin_roster.refused`).
- A stored version bumps the gateway access generation (the `gateway_auth_admin_roster` trigger)
  and `ConnectDirectoryState.generation`, in the transaction
  that stores it: a removed administrator loses admin in gateway-protected apps at once, and every
  replica's watcher reloads the roster and the next P1 snapshot carries it.
**Device-key revocations (P10, protocol v0.9.1).** `POST /api/v1/connect-bridge/revocations` (scope
`roster:write`) takes `{"revocations": [{userId, keyId, chainSeq, headHash, envelope}]}`: the full set or
the changed ones. Every entry carries its signed envelope (400 otherwise); `reason` is dropped
(migration `202612100700_round3_roster_guard_and_revocations`). Portal keeps the lowest chain position per key in `ConnectKeyRevocation`
(migration `202612100600_connect_key_revocations`): a position is never raised, a row is never deleted
(triggers). A key that names another user is refused by itself: the answer is 200 `{stored, refused:
[{keyId, userId, error: "revocation_user_conflict"}]}`, the rest of the batch is stored, and each refusal
is audited (`connect.revocations.refused`). A stored change bumps the directory generation. The same store
takes the signed documents the browser mirrors after Connect accepts them (`POST /api/v1/me/key-revocations`,
below). Portal does not verify the envelopes; hsulabd does. The signed directory
snapshot carries them as `revocations: [{keyId, chainSeq, headHash, envelope}]`, ascending by `keyId`.
Unsigned positions are never served. The administrator flags in the snapshot are derived from the roster
rows and watermark read in the same transaction as the users (M-6).

**Browser delivery of revocations (review E-1).** After Connect accepts the signed `hsulab.key-revocation/1`
documents (revoking a key, or the catch-up of an administrator's key), the browser posts the same documents to
`POST /api/v1/me/key-revocations` with `{documents: [{payload, signatures, chains?}]}` (at most 32; session
and origin check). Each document's payload must be the canonical base64url JSON of the protocol's document
(strict fields), and its `userId` must be the caller, or the caller must be an administrator of the verified
roster. Portal does not verify the signatures (hsulabd does). Stored in the same `ConnectKeyRevocation` store
(lowest position per key, never raised) and answered like the bridge: `{stored, refused}`. A failed post is
retried quietly in the browser and then dropped; Connect's push carries the same revocations.

**Chain roots (round 3).** `POST /api/v1/connect-bridge/chain-roots` (scope `roster:write`) takes
`{"chainRoots": [{userId, rootKeyId, generation}]}`, the full set or the changed ones. Portal keeps the
latest per user in `ConnectChainRoot` (migration `202612100800_connect_chain_roots`); `generation` is
Connect's per-user counter and only goes up. A lower generation, or another root at the same one, answers
refused for that user alone: the answer is 200 `{stored, refused: [{userId, error}]}` with `error`
`chain_root_lower_generation` or `chain_root_conflict`, the other users are stored, and each refusal is
audited (`connect.chain_roots.refused`). A concurrent write answers 503 and the batch is retried. The snapshot
carries them as `chainRoots: [{userId, rootKeyId, generation}]`, ascending by `userId`. The exact Connect
payload is to be confirmed by Connect; this endpoint follows the shape given for round 3.

- `200 {"stored": n, "current": {"version", "hash"} | null}`; 400 `invalid_request` or `roster_invalid`;
  429 with `Retry-After`; 401/403/503 as above. A rollback answers 409 `roster_rollback`.

Drafting and signing happen in the browser: Connect offers the next version for the chosen
administrators (`POST /api/v1/admin-roster/drafts`), the administrator signs it with a Passkey, and
Connect stores it (`POST /api/v1/admin-roster`) and pushes it here. The admin console's 管理員 page
reads the result from `GET /api/v1/admin/admin-roster`.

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
`iat`, `exp` (`exp − iat = 300`). No `nbf`, no `jti`.

`auth_time` (Unix seconds, floored) is that session's `verifiedAt`, the same value Portal's
five-minute recent-verification rule reads. It moves only with a real verification:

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
verification time is the sign-in, so Connect's five-minute `auth_time` gate is met by signing in
again; Portal's own 確認是你本人 never accepts a key sign-in. P1 carries `users[].automation: true`
(with `hasPasskey: false`), so its chain starts at the CLI key (first use). Connect reports each
document it signs (`connect.automation_signed`) and revokes its chain keys when the account
leaves ACTIVE; `POST /api/v1/admin/automation-accounts/{id}/revoke` does that in one step. Its
address `<username>@automation.invalid` is reserved and no mail path sends to it.
