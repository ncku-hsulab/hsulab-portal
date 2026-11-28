# hsulab-portal security fixes (uncommitted, branch claude/admiring-franklin-7pdx3r, base 07e50f2)

Nothing committed or pushed. `.github/` not touched by me (its working-tree diff, which bumps bun to 1.4.4, belongs to someone else).

## Changes

### 1. SAML input hardening (report F1, F4)
- `apps/api/src/idp/saml-validator.ts`: new `acceptableSamlXml(bytes)` byte gate. It rejects input that:
  - is empty or larger than 64 KiB
  - starts with a UTF-8 BOM, or contains NUL
  - is not valid UTF-8 (`TextDecoder` fatal), or contains U+FFFD (samlify passes the validator an already-decoded string, so lost bytes and lone surrogates show up as U+FFFD)
  - contains any `<!` other than `<!--` or `<![CDATA[`. This covers DOCTYPE, ENTITY, ELEMENT and ATTLIST in any letter case, including inside comments.
  - has an `<?xml … encoding=…?>` declaration naming anything other than UTF-8 (closes UTF-7 / ISO-2022 tricks), or an unterminated declaration.
  - samlify's own templates contain no `<!`. Comments and CDATA are still allowed, so third-party SPs that send them keep working.
- `validateSamlXml` encodes the string once, runs the same gate on those bytes and writes those exact bytes to xmllint's stdin. It also adds a `stdin` error handler: before, an EPIPE there could be unhandled.
- `apps/api/src/idp/saml.ts` `validateRequest`: decodes `SAMLRequest` exactly as samlify does (`Buffer.from(decodeURIComponent(v), "base64")`), inflates with a cap and runs the byte gate before samlify or any spawn.
  - The POST step re-runs the same `validateRequest` on the stored query.
  - `validateSamlXml` is the only `setSchemaValidator` hook, so every samlify path is gated. SP metadata parsing uses xmldom, not xmllint.

### 2. Child process environment (F2)
- New `apps/api/src/lib/child-env.ts` `minimalChildEnv()` returns `{PATH, LANG: "C"}`.
- Used by xmllint (`saml-validator.ts`) and by the openssl `sh -c` in `apps/api/src/features/application-sso/settings.ts`.

### 3. xmllint concurrency and SAML rate limit (F3)
- Semaphore in `saml-validator.ts`: at most 4 running, a bounded queue of 32, and beyond that `SamlValidatorBusy`.
  - The slot is released in `finally` after the child's `close` or `error`. The 3 s timeout now kills with SIGKILL, and a killed process frees its slot (tested).
- samlify swallows validator errors, so `withValidatorBusySignal` (AsyncLocalStorage) carries "busy" out. `saml.ts` answers 503 with `Retry-After: 5`.
- Per-visitor limit on `/sso/*`: 120 requests per minute, then 429 with `Retry-After: 60`.
  - It uses the existing trusted-proxy logic, now shared as `visitorAddress()` in `apps/api/src/lib/device.ts`. `clientInfo` was refactored onto it with the same behaviour.
  - Production check: k8s reaches 3003 through the in-pod Traefik on 127.0.0.1, and NAS trusts `TRAEFIK_APP_IP`, so visitors get separate keys.
- The limiter moved from `features/notifications/act.ts` to `apps/api/src/lib/rate-limit.ts`, and its imports were updated.
  - When full, it evicts expired windows first and then the oldest keys, instead of `hits.clear()`, so flooding new keys can no longer reset active counters.
  - Added `sourceKey()`: IPv6 addresses count per /64.

### 4. Mailbox quadratic regex (F5)
- `apps/api/src/features/mailbox/storage.ts` `htmlText`: the comment, doctype and head regexes are replaced by a linear `stripSpans()` scan. It removes the same spans leftmost-first, and stops when an opening has no close.

### 5. Reauth second-factor race (B1)
- `apps/api/src/features/account/reauth-routes.ts` `/me/reauth/mfa/verify` now runs as one transaction:
  1. Lock the User row with `SELECT … FOR UPDATE`. This is the same order sign-in MFA and MFA reset use: user, then factor/session.
  2. Count failures.
  3. Attempt the code.
  4. On a wrong code, write the failure audit row in the same transaction and return normally, so the row is committed. A wrong code writes nothing else.
- Sign-in MFA (`features/auth/mfa-routes.ts`) checked: it increments `attempts` atomically per challenge before the attempt (`updateMany … attempts < 5`), so it has no count-then-attempt race. No change.

### 6. Email code vs email change (A1, A1b, A1c, A2, B5)
- Schema: enum `EmailCodePurpose {SIGN_IN, REAUTH}`, plus nullable `EmailChallenge.purpose` and `EmailChallenge.email` (`prisma/schema.prisma`). Hand-written migration `prisma/migrations/202611280003_email_challenge_purpose/migration.sql`; `migration-plan.classify` rates it online-safe. `bun run db:generate` ran.
- `apps/api/src/features/auth/email-code.ts`:
  - `issueEmailCode(db, config, mailer, userId, purpose)`:
    - Locks the User row with `SELECT email, status … FOR SHARE` inside its serializable transaction, and mails the address it read under the lock.
    - Stores `purpose` and `email` on the challenge.
    - Eligibility follows the existing rules: sign-in needs status ≠ DISABLED, reauth needs ACTIVE. Otherwise it returns `"ineligible"`; the reauth route maps that to 401.
    - Cooldown and daily quota are now per purpose. Legacy rows with a null purpose count toward both until they age out.
  - `checkEmailCode(db, config, user, purpose, code)`: reads only the latest challenge of that purpose and requires `challenge.email === user.email`. Null rows are rejected.
  - New `consumeEmailCode(tx, …)`: locks the User row first, then consumes the code only if `purpose` and `email = current email` match and the code is open.
  - `CODE_MS` is confirmed as 600 000 ms (10 min).
- Callers: `apps/api/src/features/auth/routes.ts` (public start/verify, `SIGN_IN`) and `reauth-routes.ts` (`REAUTH`).
  - Wrong public guesses only touch `SIGN_IN` rows, so they cannot burn reauth codes.
  - Public sign-in verify now takes the User lock before touching the challenge, the same order as `applyEmailChange`. This removes the A1c deadlock.
- Per-source limits, in memory per replica (there is no DB-backed limiter in the codebase):
  - `/auth/email/start`: 30 per 10 minutes. The check runs before any lookup, so a 429 reveals nothing about whether an account exists.
  - `/auth/email/verify`: 60 per 10 minutes.
  - Both return `429 rate_limited`, which the dashboard already shows as "請求太頻繁".
  - `apps/api/openapi.json` and `apps/dashboard/src/api/schema.gen.ts` were regenerated for the new 429s.
- `apps/api/src/features/account/email-change.ts` `applyEmailChange`, shared by the self-service and admin paths: also runs `mfaChallenge.deleteMany` for the user. It already locked User first.
- Integration fixtures that insert challenges directly now set `purpose` and `email`: `apps/api/test/email-flow.integration.ts`, `apps/api/test/email-change.integration.ts`.

### 7. Bun 1.3.14 → 1.4.4
- Changed: `mise.toml`, `Dockerfile`, `deploy/k8s/backup.Dockerfile`, `package.json` `packageManager`, `WORKSPACE.md`, `docs/LOCAL-DEVELOPMENT.md`, `deploy/k8s/README.md`. Node is unchanged at 24.20.0.
- `bun install --frozen-lockfile` and plain `bun install` both report no changes; `bun.lock` is byte-identical.

## Tests added
- `apps/api/test/saml-hardening.test.ts` (6 tests):
  - Byte gate accept/reject matrix:
    - Rejected: UTF-16LE/BE, BOMs, NUL, invalid UTF-8, U+FFFD, DOCTYPE/doctype/ENTITY/ELEMENT, DOCTYPE inside a comment, UTF-7/UTF-16 declarations, unterminated declaration, empty, oversize.
    - Accepted: plain request, UTF-8 declaration, comment, CDATA, non-ASCII text.
  - Rejected strings never spawn xmllint (spawn spy via `syncBuiltinESMExports`). Valid requests spawn with env keys exactly `[LANG, PATH]` and no `DATABASE_URL`.
  - Semaphore: 4 running, 32 queued, then busy. The busy signal survives samlify swallowing the error. A 3 s kill frees the slot. All slots drain.
  - openssl spawn env has no secrets.
  - End to end on `GET /sso/test-sp`:
    - UTF-16LE/BE, BOM, NUL, DOCTYPE and double-encoded UTF-16 payloads → 400 with 0 spawns.
    - A real samlify-signed request → 200 continue page with real xmllint and a clean env.
  - Per-visitor 429 after 120 requests (another visitor is unaffected), and 503 with `Retry-After` while the validator pool is full.
- `apps/api/test/auth-races.test.ts` (7 tests, fake Prisma that holds row locks until the transaction ends):
  - 30 parallel wrong reauth codes → exactly 5 attempts, 5 × 400, 25 × 429, 5 committed failure rows.
  - A code issued during an email change goes to the new address, and the user row is locked first.
  - Disabled/pending eligibility.
  - Purpose and address binding: null rows rejected, cross-purpose rejected, a code checked before an address change is refused at consume.
  - Anonymous public quota exhaustion plus 6 wrong public guesses do not affect a reauth code or the reauth quota.
  - Per-source 429 on start and verify.
  - Email change deletes pending MFA challenges after locking the user row first.
  - Mutation-checked: reverting each fix (reauth lock, email binding, per-purpose budget, MFA delete, purpose filter) makes the matching test fail.
- `apps/api/test/mail-html.test.ts` (+2): equivalence with the former regex chain on edge cases, and 500k-character adversarial inputs (`<!--`×125k, `<head`×100k, `<!doctype`×56k, mixed) each under 200 ms.

## Check results
- `bun run typecheck` (openapi:check + tsc): pass. Dashboard `tsc --noEmit`: pass.
- `node --test apps/api/test/*.test.ts`: **217 tests, 216 pass, 1 fail**. Baseline was 202 tests with 201 passing.
  - The one failure is the pre-existing `saml.test.ts:250` `saml.SamlLib` undefined. On Node 22 it is exported only on `default`.
  - That failure means the existing replay test never reaches its happy path locally. The new end-to-end SAML test covers the valid signed request instead.
- `bun run lint`: exit 0. One pre-existing warning in `apps/api/test/app-categories.integration.ts:102`, a file I didn't touch.
- `bun run format:check`: pass.
- `*.integration.ts` were not run (no database). Fixtures were updated so they should still pass in CI.

## Not done / needs a user decision
1. **Verify the redirect signature before xmllint** (F1 recommendation 1). samlify still runs xmllint before checking the signature, so unsigned look-alikes still reach the semaphore. Doing this needs our own octet-string verification ahead of samlify, which is a protocol-flow change. Portal currently accepts no unsigned-request SPs (`wantAuthnRequestsSigned: true` everywhere, and `signedQuery` requires `Signature`), so it would be safe, but it is a design change.
2. **Limit thresholds** are guesses chosen for a shared lab NAT: SAML 120/min, start 30/10 min, verify 60/10 min. They live in memory, so each replica counts separately; a DB or Redis limiter would be a new component.
3. **Per-source keys trust the forwarded IP headers from the trusted proxy.** The trusted peer is configured (127.0.0.1 sidecar on k8s, `TRAEFIK_APP_IP` on NAS). If that proxy does not strip client-supplied `cf-connecting-ip`, a client can rotate keys. The semaphore and per-account DB limits remain the hard bounds.
4. **Rolling deploy:** codes issued by an old-release replica (null `purpose`) are refused by new replicas, so a user mid-login during rollout must resend.
5. **Inbox ceiling:** a separate quota per purpose means one account can receive up to 20 codes a day (10 sign-in + 10 reauth) instead of 10. This was requested, but it changes the documented "shared quota" intent in the old comment.
6. **New user-visible error pages:** SAML 429 "登入要求太頻繁，請稍候一分鐘再試。" and 503 "登入服務暫時忙碌，請稍候再試。". A queued SAML request can wait up to about 24 s in the worst case.
7. **Not addressed** (outside this task or needing a product decision):
   - Anonymous burning of *sign-in* codes (A2, point 3: binding to a browser/opaque id)
   - A2b timing side channel
   - B2 consent
   - B3 token lifetime
   - B4 email-only reauth with TOTP enabled
   - F6 libxml2 version pinning and image scanning
   - F13 production-only install
8. **Bun mentions left alone:**
   - `devtools/UI_STACK.md` says both repos use Bun 1.3.14. It is shared with the website repo and is an approval record.
   - `REQUIREMENTS.md:267` and `docs/SECURITY-REVIEW-2026-10-08.md` are historical records.
   - The website repo needs its own bump.
