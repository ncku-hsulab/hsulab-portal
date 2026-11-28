# hsulab-web security fixes (uncommitted)

- Repo: `/home/user/hsulab-web`, branch `claude/admiring-franklin-7pdx3r`, base `f53156c`. Nothing committed or pushed.
- `.github/` not touched by me. `git status` shows `.github/workflows/ci.yml` and `release.yml` modified; someone else made those edits.
- Portal not modified.

## Check results (local Bun 1.4.4, Node 22.23.5)

| Check | Result |
|---|---|
| `bun run typecheck` | pass |
| `bun run test` | **200/200 pass** (baseline 183; 17 new tests) |
| `bun run format:check` | pass (exit 0) |
| `bun run lint` | pass (exit 0) |
| `bun audit` (no ignore) | "No vulnerabilities found (checked 672 packages)" |
| `bun install` | "no changes"; `bun.lock` byte-identical |
| `bun run build` | pass (vite + booking-expiry worker bundle) |
| `bun deploy/check-server.mjs` | pass ("health, path boundary, body limit and SSR passed") |
| Manual check on the built server | 13 MiB body: connection refused by Bun. 5 MiB to `/api/notifications/act`: 413. 31st POST with a new X-Forwarded-For each time: 429. A different peer address gets its own window, so `getRequestIP()` does resolve the peer. |
| `bun run test:integration` | not run: no database |
| `bun run test:ssr` | fails at `/zh: canonical` because there is no `.env.local` (`WEBSITE_PUBLIC_ORIGIN` unset). This is the environment, not the change. Baseline not re-run. |

## Changes

### 1. Post slug hijack
- `src/features/auth/server/permissions.server.ts`: new `canEditAnyPost` and `canEditEveryPost`.
- `src/features/content/server/content-admin.functions.ts`:
  - **Create** (non-page): the translation group is loaded for the submitted slug. If the group is non-empty, the actor must be able to edit at least one post already in it, else FORBIDDEN. An empty group is free. Editors and admins pass as before (`canEditPost` semantics).
  - **Update rename**: every sibling in `renamed` must pass `canEditPost`, else FORBIDDEN.
  - `translate` is unchanged (it already checks the source post and copies its authors).
- Tests:
  - `test/permissions.test.mjs`: new unit test.
  - `test/content-slug-ownership.integration.mjs`: new, not run (no DB). Covers member B being refused a translation of A's post; A adding their own translation; co-author B refused a group rename; A's slug left unchanged.

### 2. Central identity status
**What the directory actually exposes** (`hsulab-portal/apps/api/src/idp/member-directory.ts`):
- It needs a **website admin's user access token**. There is no service credential, so the booking worker cannot call it.
- It returns only `ACTIVE` and `PENDING` accounts: `subject`, `displayName`, `username`, `email`.
- It returns no status, no `emailVerified` and no roles.

So the full worker-based sync is not possible. I used the documented fallback:
- **New column** `Member.identityRevokedAt`, nullable. Added in `prisma/schema.prisma` and migration `prisma/migrations/202611280006_identity_revoked/migration.sql`, written by hand.
- **Set when Portal gives an authoritative answer:**
  - a directory subject lookup comes back 200 with no match (the account is disabled or deleted);
  - a *successful* UserInfo has no website role or no verified email.
- **Cleared** by a verified sign-in that has roles, or by a rebind.
- **Not set on UserInfo 401 or refresh `invalid_grant`.** Portal also rejects tokens for an ordinary logout, a self-service email change (it revokes other sessions) and refresh expiry. Treating those as revocation would cut off notifications for normal users. A test asserts this.
- **Directory sync:** `src/features/auth/server/directory-sync.server.ts`.
  - When an admin's verified session refreshes UserInfo, `scheduleCentralAccountSync` runs a detached pass at most every 6 h. After a failure it retries in 15 min.
  - The pass looks up each bound subject. Unlisted accounts are marked revoked.
  - When the listed email differs and the profile already had a verified `notificationEmail`, the address is updated, so changes arrive without the person logging in. Portal applies a change only after the new address is confirmed. Profiles with no address (pending or never logged in) are not given the directory email.
  - A failed lookup stops the pass and is never read as a revocation.
  - `getMemberAccount` (admin opens a member's account panel) also marks the member when the lookup says "missing".
  - `fetchCentralAccounts` now delegates to `fetchDirectory`.
- **Gating** (`src/features/auth/lib/identity-status.ts`): a profile is active when it is bound and `identityRevokedAt` is null.
  - `delivery.server.ts`: email and push are SKIPPED with `inactive_recipient` before anything is sent.
  - `calendar-feed.server.ts`: the ICS feed returns 404.
  - `action-tokens.server.ts` and `act.server.ts`: action tokens return FORBIDDEN before the topic's authorize/run.
  - `admin-recipients.server.ts`: admin recipients exclude inactive profiles.
- Other files: `identity.server.ts`, `identity-status.server.ts` (raw-SQL mark and clear, so `updatedAt` is untouched), `member-accounts.functions.ts`.
- Tests:
  - `test/identity-status.test.mjs` (new; db stub keyed on `@/server/db.server`): active rule, directory verdict, sync pass (marks, email follow, outage leaves rows unchanged), delivery skip, ICS 404, action token FORBIDDEN without consulting the booking, admin-recipient filter.
  - `test/identity-session.test.mjs`: stub keys added for `./identity-status.server` and `./directory-sync.server`. Asserts the mark on a role-less UserInfo, the clear on a verified sign-in, that the sweep is scheduled, and no mark on 401.

### 3. Unbind/rebind cleanup and push device ownership
- `member-account-merge.server.ts`:
  - `linkAccount` locks the row and reads the previous binding.
  - When the account changes (unbind, a different subject, or a different issuer), `dropSessionlessCredentials` deletes push subscriptions, the calendar feed and unused action tokens. The `identityRevokedAt` value is reset to null, or to the holder's value on a takeover.
  - On a takeover this runs *before* the holder's own devices and feed move in, so leftovers on the target cannot win.
  - The lock order stays fixed (sorted ids).
- `preferences.server.ts` `savePushSubscription`:
  - An endpoint owned by another member moves to the caller **only when `p256dh` and `auth` also match** (compared with `timingSafeEqual`). The browser returns the same subscription and keys to the next user, and the `auth` secret never leaves that browser or this server. The previous member's row is deleted.
  - An endpoint with mismatched keys still gets FORBIDDEN, so knowing an endpoint is not enough.
- Logout: `src/routes/auth/logout.ts`, `identity.server.ts` `endSession(pushEndpoint)`, `push-client.ts` `attachPushEndpointOnSubmit`, `sidebar.tsx`.
  - The sign-out form reads this browser's existing endpoint, without registering a service worker, waiting at most 1 s.
  - It then posts a fresh form, because the Radix menu may unmount the original.
  - The server deletes that endpoint only from the signed-out member's rows.
  - Without JS, logout works as before.
- Tests: `test/identity-status.test.mjs` (`changesAccount`, `dropSessionlessCredentials`, `transfersDevice`). `test/push-ownership.security.mjs` (manual DB test) gains a same-keys transfer case.

### 4. Open redirect
- The rule moved to `src/features/auth/lib/return-path.ts` so the client route can import it. It rejects non-strings, `//`, any `\`, control characters and values over 2048 characters.
- `identity.server.ts` re-exports it. `src/routes/login.tsx` now uses the same helper.
- Test: `test/auth.test.mjs`.

### 5. Member photo and share image
- New `src/server/image-decoding.server.ts`:
  - Magic-byte sniff: JPEG, PNG, WebP, GIF, and HEIF/AVIF by ftyp brand.
  - `sharp.block({operation:["VipsForeignLoad"]})`, then unblock the Jpeg/Png/Webp/Nsgif/Heif buffer loaders. Verified locally: SVG and TIFF are refused, the five formats still decode.
  - `limitInputPixels` and `failOn` are on the same instance used for `metadata()`.
  - `.timeout({seconds:10})` on every pipeline.
  - At most 2 images process at once and 8 wait. Beyond that the result is PhotoError UNAVAILABLE.
- `media.server.ts` and `site-seo.server.ts` sniff before any sharp call and require sharp's format to match the sniff. The accepted lists are unchanged: photos jpeg/png/webp/gif/heif, share image jpeg/png/webp.
- Test: `test/image-decoding.test.mjs`, with real sharp.

### 6. Request body size
- `deploy/server.mjs`: `maxRequestBodySize = 12 MiB`. The largest legitimate body is the 8 MiB `maxPhotoBytes` plus multipart framing.
- `deploy/check-server.mjs` asserts that a 13 MiB body is refused.
- `act.server.ts` `readLimitedText`: rejects a `Content-Length` over 1000 and otherwise reads the stream only up to 1000 bytes, then cancels. Result: 413.

### 7. act.ts rate limit
- The route is now `POST: ({request}) => actResponse(request, getRequestIP())`, and the logic moved into `act.server.ts`.
- `getRequestIP()` without options reads `Request.ip`, which `deploy/server.mjs` already sets: the TCP peer, or `cf-connecting-ip` only when the peer is in `TRUSTED_PROXY_IPS` (k8s: the Traefik sidecar on 127.0.0.1).
- X-Forwarded-For is ignored. Its rightmost hop, appended by Traefik, is the cloudflared pod, so it would merge all clients into one key.
- If the edge stops setting `cf-connecting-ip`, the key falls back to the proxy peer. Per-client limiting then becomes coarse, but the global ceiling still applies.
- Test: `test/act-endpoint.test.mjs`.

### 8. Event URL
- New `src/features/booking/lib/event-url.ts`: `z.url({protocol:/^https?$/}).max(2000)`. Used by both schemas in `booking.functions.ts`.
- Hosts are not restricted: intranet and loopback links still work.
- Test: `test/event-url.test.mjs`.

### 9. Bun 1.4.4
- Updated: `Dockerfile` (both stages), `mise.toml`, `AGENTS.md`, `README.md`, and `packageManager` in `package.json` (there is no `engines` field).
- `bun audit` passes without the ignore, so `--ignore=GHSA-fc5q-39xc-vjpf` is removed from `check`. The README now notes the advisory was withdrawn.
- `README.md` also has a new "Account status" bullet.

## Skipped, and why
- Integration and SSR tests: no DB and no `.env.local`. The two new DB-backed tests are written but not run.
- Excluding revoked members from the bookable list, and stopping reminder or invitation *creation* for them (audit A4-5): this changes what users see when booking. Deliveries to them are already skipped.
- Hiding other members' translation titles in `listAdminContent` `versions` (B2 part 3): changes admin UI content.
- An admin "revoke this member's ICS" action, and invalidating action tokens on logout: these are new features or UX, not requested.

## Needs a user decision
1. Should a central logout, email change or refresh `invalid_grant` also stop notifications or ICS? It currently does not, because that would cut off ordinary users.
2. Is it acceptable that any admin's session drives a directory check every 6 h with that admin's token (one request per bound member)?
3. A re-enabled Portal account stays marked until that person signs in again. Should the directory pass clear the mark automatically when the account reappears?
4. Signing out now removes this browser's push device, so after signing back in the user must turn push on again (requested behaviour, but visible).
5. Should revoked members be hidden from booking and invitation lists?

## What Portal would need to expose
- A **service-authenticated** status endpoint the worker can call without an admin session, for example client-credentials scoped to the website client. Per subject it should return:
  - `status` (ACTIVE/PENDING/DISABLED/deleted);
  - verified email plus `emailVerified`;
  - the website roles for this client;
  - ideally `updatedAt` or a version for ordering.
- Or **revocation events** (a webhook or back-channel logout carrying a reason) that separate "account disabled or role removed" from "session ended".

With either, `identityRevokedAt` and the email update can run from the booking worker, and the admin-token sweep can be removed.
