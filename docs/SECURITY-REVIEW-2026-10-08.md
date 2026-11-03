# Portal and Website Security Review — 2026-10-08

## Assessment

The reviewed management APIs enforce authorization on the server. This review did not find an anonymous or ordinary-member bypass into the tested Portal administrator operations. The initial audit reproduced two authorization/recovery defects locally and confirmed that production access logging retained token-bearing calendar paths. Website v0.1.9, Portal v0.1.12 and the targeted ingress updates are now deployed with their remediations. Historical evidence below describes the initial audit, not current runtime behavior.

| ID  | Priority               | Finding                                                                        | Evidence                                                        |
| --- | ---------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| F1  | P1                     | MFA reset permits email-only recovery of full administrator access             | Real local database and HTTP handler reproduction               |
| F2  | P2                     | A member knowing another member's Push endpoint can replace its owner and keys | Real local database reproduction                                |
| F3  | P2                     | Private calendar bearer tokens are retained in proxy access logs               | Production configuration and synthetic request/log confirmation |
| F4  | P2 hardening           | Public HTML lacks a browser security-header baseline                           | Live HTML response headers                                      |
| F5  | Dependency maintenance | Website locks an affected `source-map-js` version                              | Dependency audit; remote exploitability not demonstrated        |

Priorities describe project remediation order, not independently calculated CVSS scores. A confirmed vulnerable dependency is distinguished from a confirmed reachable application exploit.

## Remediation status

| ID  | Current working-tree result                                                                                                                                                                                                       | Release boundary                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Persistent MFA recovery state, five-minute restricted sessions, shared API/protocol policy and serialized reset/setup/verification. Re-enrollment leaves the recovery session restricted; fresh verified sign-in restores access. | Additive migration and Portal v0.1.12 are deployed after an acknowledged encrypted NAS backup. The production image matches the passing exact-commit CI.                                                                                               |
| F2  | Push endpoint ownership is immutable. An owner-qualified atomic upsert rejects foreign writes; owner key updates still work.                                                                                                      | Real database regression passed. Website v0.1.9 is deployed with its verified immutable digest.                                                                                                                             |
| F3  | All three rendered Traefik proxies drop core fields and headers by default and keep only operational fields.                                                                                                                      | Website/Portal ConfigMaps and proxy arguments are deployed. Fresh synthetic requests and bounded live logs contain no URL/header fields or query sentinel. Apps-gateway remains undeployed; historical logs are retained for private assessment. |
| F4  | Both HTML origins receive enforced base/object/frame CSP, frame denial, no-referrer, one-day host-only HSTS and a Permissions-Policy baseline.                                                                                    | Both public HTML responses carry the deployed baseline. Full script/resource CSP remains report-only until SSR nonces and resource compatibility are verified.                |
| F5  | Website resolves `source-map-js` to `1.2.2` through a targeted Bun override/lockfile change.                                                                                                                                      | Dependency audit reports no known vulnerabilities; build, SSR and relevant content checks passed. Website v0.1.9 is deployed.                                                                    |

The implementation reuses existing layers: a shared session policy, explicit persisted recovery state, PostgreSQL transaction/row locks, an owner-qualified database write, and native Traefik configuration. Existing roles and account data are retained. There is no new authorization framework or blanket administrator Passkey requirement.

The finding descriptions below retain the initial audit evidence. They describe the original behavior, not the corrected releases. Concurrent Gateway development was preserved; the initial Gateway source review does not certify later implementation changes. The subsequent targeted ingress changes have private checkpoints and preserve images, Secrets, storage, Tunnel routes and unrelated services.

## Scope and method

- Reviewed both repositories' current working trees: Portal HEAD `23afedc`, website HEAD `6799165`, with existing uncommitted changes. These revisions alone do not identify all reviewed content or prove that it is deployed.
- Traced API handlers, shared authentication helpers, Server Functions, database ownership filters, OAuth/OIDC/SAML boundaries, mailbox permissions, content visibility, calendar/booking operations, and deployment ingress settings.
- Exercised unauthenticated, ordinary-member, revoked-session, expired-session, disabled-account, and cross-account scenarios through focused checks.
- Production work was limited to read-only configuration/status inspection, unauthenticated HTTP requests, and a synthetic nonexistent calendar-token request. No real user's private calendar, email, credentials, or session was used to demonstrate an exploit.
- The initial audit made no application fix, dependency change, commit, or deployment. Subsequent authorized remediation preserved concurrent development, committed the reviewed fixes, applied additive migrations and deployed website v0.1.9 and Portal v0.1.12 through the existing backup/release flow. Targeted ingress changes were checkpointed separately.

## F1 — MFA reset restores full administrator access without enforced recovery

**Affected code:** `apps/api/src/features/admin/security-routes.ts:89–109`, `apps/api/src/features/auth/sign-in.ts:49–65`.

The reset handler deletes the target's TOTP credential, recovery codes, and pending MFA challenges, then revokes existing sessions. It does not persist a recovery/re-enrollment requirement. The next email-code login reaches `prepareSignIn`; without a confirmed TOTP row, that helper immediately creates an ordinary session. The target's administrator role is retained and becomes usable immediately.

Local reproduction created two synthetic administrators and a confirmed TOTP credential for the target:

1. Before reset, email-code verification returned `202` and required MFA.
2. An authorized administrator reset the target's MFA through the actual HTTP handler.
3. A new email-code verification returned `200` with a full session.
4. That session successfully called `GET /api/v1/admin/users` with status `200`.

**Impact and prerequisites:** after an authorized reset, control of the target's email is sufficient to regain its retained administrator privileges without completing the required recovery process. This is not evidence that an anonymous user can invoke the reset endpoint.

`REQUIREMENTS.md:98` explicitly requires a re-enrollment state and prohibits silently restoring full management rights after clearing MFA. The separate approved policy at `REQUIREMENTS.md:86` permits normal administrator operations with a valid session and role; this finding does not propose changing that policy to require Passkey for every operation.

**Recommended correction:** persist recovery-required state atomically with the reset. Permit only the approved recovery flow until it is satisfied, and enforce the state in shared sign-in/session/grant checks across all login methods. Keep existing roles and records, but prevent a recovery-only session from accessing management, application tokens, or other protected data. Preserve notification and audit behavior.

**Acceptance:** the regression below must reject the post-reset administrator read. Completing the approved recovery must restore access; switching login methods or reusing an old session/token must not bypass recovery. No production MFA reset was performed during this review.

## F2 — Push subscription reassignment crosses the account boundary

**Affected code:** website `src/features/booking/server/notification-settings.server.ts:75–105`; authenticated caller in `notification.functions.ts`.

The endpoint is the unique key for `pushSubscription.upsert`. Its update branch overwrites `memberId`, `p256dh`, and `auth` with the current caller's values, even when the existing row belongs to another member. The authenticated wrapper supplies the caller's own member ID correctly; the object-level ownership failure occurs in persistence.

Local reproduction registered an endpoint for member A, then submitted the same endpoint as member B using different syntactically valid keys. The row retained its ID but changed owner and keys. A separate focused check confirmed member B could then delete it through the owner-filtered removal operation. No notification or outbound Push request was sent.

**Impact and prerequisites:** an authenticated member who learns another member's endpoint can corrupt or remove that member's notification subscription. No endpoint enumeration, anonymous takeover, or private-message disclosure was demonstrated.

The original comment described intentional reassignment on a shared browser. That legitimate use case does not justify accepting a foreign endpoint with unrelated keys. The correction rejects implicit transfer; no separate device-transfer workflow is implemented.

**Recommended correction:** reject an update to a foreign-owned endpoint unless a specifically verified transfer flow proves possession of the existing subscription. Check ownership and perform the write atomically, so concurrent requests cannot bypass the check. Define the shared-browser transfer behavior explicitly rather than treating a client-supplied endpoint as ownership proof.

**Acceptance:** member B cannot change ownership, replace keys, or delete member A's subscription. The owner's normal updates and the explicitly approved shared-browser behavior remain usable.

## F3 — Calendar bearer tokens leak into production access logs

**Affected code:** website `src/features/booking/server/calendar-feed.server.ts:38–80`; Portal `deploy/k8s/render.mjs:202–204` and `384–386`.

Calendar subscription URLs have the form `/calendar-feed/<token>.ics`. The token alone authorizes reading the member's calendar feed, including private event fields. It is generated with strong randomness and stored as a hash/sealed value, but it remains usable until explicitly rotated or revoked.

Traefik access logging is enabled in JSON format. The configuration drops request headers, while retaining the default core fields. A request through the running production website proxy with a randomly generated nonexistent token returned `403`; its exact token-bearing path was nevertheless present in `RequestPath`. No valid feed token or calendar contents were used.

**Impact and prerequisites:** someone with access to these logs could replay a valid subscription URL obtained from a legitimate logged request, even without the calendar owner's application permissions. The synthetic check proves path retention, not that a real token was stolen or successfully replayed.

**Recommended correction:** remove token-bearing paths from logs before they are written. Use a minimal core-field allowlist, or disable access logging for sensitive routes using the deployed Traefik version's supported configuration. Check other logs/traces and URL-bearing fields as well. Header suppression alone is insufficient. Privately assess retained logs and rotate affected calendar subscriptions after fixing logging; never print real tokens in an audit report.

**Acceptance:** a synthetic token cannot be found in any resulting access log or trace, while route/status/duration telemetry remains useful. Traefik documents core-field and header selection separately in its [access-log configuration](https://doc.traefik.io/traefik/reference/install-configuration/observability/logs-and-accesslogs/).

## F4 — Browser security headers do not cover the delivered HTML

Live `200` HTML responses from `https://hsulab.net/zh` and `https://portal.hsulab.net/` included `X-Content-Type-Options: nosniff`, but did not include:

- `Content-Security-Policy`, including `frame-ancestors`;
- `X-Frame-Options`;
- `Referrer-Policy`;
- `Strict-Transport-Security`;
- `Permissions-Policy`.

Portal's Hono security middleware protects API responses; it does not automatically protect the separately served dashboard HTML. The ingress header middleware currently adds `nosniff` and HTTPS forwarding information, not a complete browser policy.

**Impact:** missing protection against framing and missing containment/referrer controls weaken defense in depth. This review did not demonstrate a clickjacking exploit, stored-XSS exploit, or administrator-cookie exposure. Cookie and browser behavior still affect those scenarios.

**Recommended correction:** apply the intended baseline to actual HTML responses, including SSR and error pages. Disallow framing unless an approved embedding use case exists. Introduce a compatible CSP in report-only mode before enforcement, accounting for the existing SSR and animation implementation. Set an explicit referrer policy. Enable HSTS after verifying the HTTPS/domain scope; do not blindly preload or include every subdomain.

**Acceptance:** verify the deployed HTML responses and representative login/navigation/animation flows, not just API middleware configuration.

## F5 — Website dependency advisory

The website dependency audit reports `source-map-js` `1.2.1`; Portal's audit reports no known vulnerabilities. [GHSA-68fv-2mgg-jv7q / CVE-2026-93749](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) rates the dependency issue High and identifies `1.2.2` as the patched version. Malicious offsets in indexed source maps can block the event loop.

The website includes the dependency through its CSS/build/DOM tooling. This review did not identify an API accepting attacker-supplied indexed source maps or reproduce a remote denial of service against the website. The inspected CSS generation path uses `SourceMapGenerator`; package presence alone is not proof of a vulnerable request path.

**Recommended correction:** resolve the affected transitive dependency to the patched version using a targeted lockfile/override change, following the existing Bun workflow. Run the relevant build and rich-content checks. Avoid unrelated bulk dependency upgrades.

## Authorization controls that held in the reviewed paths

| Boundary                       | Observed server behavior                                                                                                               | Verification                                                      |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Portal administration          | Current database session, account status, expiry/revocation, and administrator role are checked before protected persistence           | 205 negative-handler checks across 41 registered admin operations |
| Session management             | Personal session queries are owner-scoped; foreign revocation is rejected                                                              | Integration check                                                 |
| Reauthentication               | Own-account verification updates the same session; no revival, new session, or account switch                                          | Integration check                                                 |
| Passkeys                       | Owner-scoped rename/revoke and challenge replay/counter checks                                                                         | Integration check                                                 |
| Role/status changes            | Existing sessions are revoked; last active administrator is protected                                                                  | Source review and targeted existing checks                        |
| Mailbox storage API            | Signed method/path/body/actor/session plus independent storage authentication; current session and mailbox ACL are rechecked           | Database/S3 integration and Worker checks                         |
| Mailbox objects                | Personal ownership and shared grants apply to messages, raw content, and attachments; shared readers cannot trash messages             | Integration check                                                 |
| Application credentials        | Administrator/recent-verification/origin/version checks protect secret operations; SAML private keys are not returned                  | Source review                                                     |
| OIDC and gateway               | Client/redirect/session/role bindings are checked; public clients cannot disable PKCE; forwarded headers alone do not authorize access | Source review                                                     |
| Website identity               | Verified issuer/subject binding and website-specific roles; no email-based auto-linking                                                | Source review and identity checks                                 |
| Website administration/profile | Backend identity checks and restricted write fields; self-service does not expose identity/admin/visibility fields                     | Source review and member integration checks                       |
| Public content/search          | Published/public filters and private-page guards keep reviewed draft/internal content out of public results                            | Visibility/search integration checks                              |
| Calendar and booking objects   | Owner/participant/state checks constrain private reads and changes                                                                     | Booking integration checks                                        |
| Rich content                   | Server sanitization rejects unsafe HTML, scripts, URLs, and unsupported elements                                                       | Sanitizer checks                                                  |

The 205-check matrix called real registered handlers with valid request inputs and a mocked persistence boundary. It tested anonymous, member, revoked, expired, and disabled actors, and failed if protected persistence was reached. All 205 checks passed, with no input-validation shortcuts. This is negative authorization coverage, not a live end-to-end test of every operation or a proof that all APIs are secure.

Production unauthenticated requests to `/api/v1/me`, `/api/v1/admin/users`, `/api/v1/admin/apps`, `/api/v1/admin/sync`, and `/api/v1/admin/audit` returned `401` or `403` with private/no-store caching. Production NetworkPolicies restrict application ingress to tunnel pods; policy presence was inspected, but packet-level enforcement was not penetration-tested.

## Checks and reproducibility

Existing focused checks passed: Portal HTTP guards, session ownership/revocation, reauthentication, Passkey flows, mailbox administration, mailbox storage/S3, and inbound Worker channel isolation. Website member administration, visibility, public search, and booking checks passed (24 tests); identity-session and rich-content checks passed (4 tests).

The two new security regressions now pass and run explicitly in both CI workflows, outside the normal test filename globs. They guard against nonlocal database targets and clean up their synthetic records. The MFA check refuses a populated dedicated test database. No real mail or Push delivery occurs.

From the Portal repository, with its existing local test database/schema available:

```sh
mise exec -- node apps/api/test/mfa-reset.security.mjs
```

From the website repository, with its existing local development database/schema available:

```sh
mise exec -- node --env-file=.env.local --import tsx test/push-ownership.security.mjs
```

The Portal development database and dedicated local test databases received reviewed additive schema migrations so the current application could run. Existing development accounts were not reset. Both production migrations completed after acknowledged encrypted NAS backups. Security regressions clean up their synthetic users, members and Push endpoints.

Additional remediation checks passed: Portal API/dashboard type checks and dashboard build; MFA, email-login, Passkey, reauthentication and session integration checks; website type check, build and Bun SSR check; rich-content, identity-session and notification checks. Runtime/toolchain versions remain Bun 1.3.14 and Node.js 24.20.0.

The ingress regression renders into a disposable directory and never contacts Kubernetes:

```sh
mise exec -- node deploy/k8s/check-ingress.mjs
```

An isolated container using the deployed Traefik version separately confirmed both HTML header sets and the absence of synthetic credentials in access logs. Subsequent live HTTP and bounded log checks confirmed the targeted website/Portal ingress changes. These checks do not establish a complete script CSP or certify retained historical logs.

## Policy decisions and remaining verification

- **NAS revocation:** `docs/NAS-DSM.md` explicitly documents that disabling a central account does not independently disable its NAS password or terminate DSM/SMB connections. This is a known operational boundary, not an undocumented API bypass. A coordinated disable workflow should be considered for managed bindings, with visible retry/error handling and no modification of unrelated existing NAS accounts. Actual DSM/SMB provisioning and revocation were not exercised in this audit.
- **MFA policy:** general mandatory administrator MFA is not currently an approved requirement. Do not claim the existing email-login policy offers enforced administrator MFA. F1 concerns loss of the explicitly required reset/recovery state.
- **Concurrency and runtime coverage:** working trees include ongoing development. SAML interoperability, DSM integration, production authenticated member flows, exhaustive race conditions, sustained resource-exhaustion testing, and every possible Server Function input were not fully exercised.
- **Ingress trust:** broad pod-CIDR proxy trust relies on the observed NetworkPolicies. Confirm actual CNI enforcement during a dedicated infrastructure check; configuration alone is not packet-level proof.
- **Release criteria:** F1–F3 source regressions, baseline header checks and the patched dependency checks passed. The reviewed application revisions, additive production migrations and targeted ingress updates are deployed; immutable artifacts, live headers and new access-log fields were verified. New concurrent UI changes remain a separate publication boundary. A normal image-only release does not update ingress configuration.

## Review references

- [OWASP API1: Broken Object Level Authorization](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/)
- [OWASP API5: Broken Function Level Authorization](https://api-security.owasp.org/editions/2023/en/0xa5-broken-function-level-authorization/)
- [TanStack Start Server Functions](https://tanstack.com/start/latest/docs/framework/react/guide/server-functions)

This assessment establishes specific verified results, corrected source and remaining release/verification work. It does not certify either application or replace review of subsequent changes.
