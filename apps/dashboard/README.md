# Portal dashboard

Private React, TypeScript, Tailwind, and Vite SPA. It only calls the portal API through same-origin `/api/v1` requests. It has no database, provider credentials, or infrastructure write access.

## Local development

Dependencies are declared in this directory and locked in the workspace root `bun.lock`. From this directory run `bun run dev --port 5174`, `bun run build`, `bun run lint`, `bun run format:check`, `bun run typecheck` and `bun run test`.

`.env.development` holds the local, non-secret issuer origins (`VITE_OIDC_ISSUER_ORIGIN`, `VITE_SAML_ISSUER_ORIGIN`) that a sign-in may continue to; Vite only reads it for the dev server. Production builds must set the real origins. A sign-in started by an app returns straight to that app's validated sign-in step, including when the browser already has a valid central session.

## Structure

Same conventions as the website workspace (Tailwind CSS v4, shadcn/ui on Radix, Motion, Sonner):

```
src/
  main.tsx            entry
  app/                app.tsx (session, routing), routes.ts, components/ (shell, brand, SSO card)
  components/         ui/ (shadcn), page layout, status badge, confirm dialog, filter tabs
  hooks/ lib/         use-resource, use-media-query; cn, format-date, return-to
  api/                API client and parsers; schema.gen.ts is generated (`bun run openapi` at the root)
  styles/globals.css  design tokens shared with the website workspace
  features/<name>/    pages/ and components/ (and lib/ where needed):
                      auth (login), apps, account (account, security), users,
                      applications, route-planner, operations (sync, audit, infra, status)
```

Vite proxies `/api` to `http://127.0.0.1:3001` during development. Configure the API's `PUBLIC_ORIGIN` as `http://localhost:5174` when using this proxy so POST origin checks match the browser origin. Production needs an equivalent same-origin `/api/v1` reverse proxy and SPA route fallback.

## Confirmations and re-verification

Dialogs share one surface (`src/styles/dialog.css`): a borderless card on desktop, a bottom sheet with safe-area padding on phones. Motion is a short opacity/scale/blur settle (a slide on phones) and becomes a plain fade under reduced motion.

How much friction an action gets:

- **None** — undoable or not yet saved (moving mail to the 30-day trash, removing a rule row before applying). Act immediately.
- **Confirm** — `ConfirmDialog`, for anything limited to the named item (revoke, sign out, disable, regenerate, purge one trashed message). The title states the consequence, one sentence adds detail, and the action is named by its verb (「撤銷權杖」, not 「確定」). Cancel is quiet; on phones the action sits last, under the thumb.
- **Review and hold** — deletions that take other data with them use the website's pattern (cascade list, then press and hold): `DeletionReview` with `HoldButton`. Deleting a route together with its linked sign-in app is the first. Deleting is never blocked.

Re-verification (`features/account/reauth`) offers the strongest available method as the one primary action (Passkey, else an email code) and the rest as quiet rows that open their code field in place.

## Current API contract

The API generates `src/api/schema.gen.ts` from its Zod/OpenAPI contract with `bun run openapi` at the portal root. Dashboard response parsers validate the JSON boundary against those generated TypeScript shapes; the dashboard does not import backend runtime code.

| Route                                      | Request                                                        | Response used here                            |
| ------------------------------------------ | -------------------------------------------------------------- | --------------------------------------------- |
| `GET /api/v1/me`                           | session cookie                                                 | `User`                                        |
| `POST /api/v1/auth/email/start`            | `{ identity }`                                                 | `{ ok: true }`                                |
| `POST /api/v1/auth/email/verify`           | `{ identity, code }`, eight-digit code                         | `User`, plus session cookie                   |
| `POST /api/v1/auth/logout`                 | session cookie                                                 | `{ ok: true }`                                |
| `GET /api/v1/apps`                         | session cookie                                                 | `DirectoryApplication[]`                      |
| `GET /api/v1/admin/users`                  | valid admin session                                            | `User[]`                                      |
| `POST /api/v1/admin/users`                 | `{ username, email, displayName, roles }`; valid admin session | `User`                                        |
| `PATCH /api/v1/admin/users/{id}`           | generated `UpdateUser` body; valid admin session               | updated `User`                                |
| `POST /api/v1/auth/passkey/options`        | none                                                           | `{ challengeId, options }`                    |
| `POST /api/v1/auth/passkey/verify`         | `{ challengeId, credential }`                                  | `User`, plus session cookie                   |
| `POST /api/v1/me/passkeys/options`         | recent session                                                 | `{ challengeId, options }`                    |
| `POST /api/v1/me/passkeys/verify`          | `{ challengeId, credential }`                                  | `{ ok: true }`                                |
| `GET /api/v1/me/passkeys`                  | valid session                                                  | `Passkey[]` metadata                          |
| `POST /api/v1/me/passkeys/{id}/revoke`     | recent session, owned Passkey ID that no longer roots a chain  | `{ ok: true }`                                |
| `POST /api/v1/me/passkeys/{id}/chain-link` | recent session, owned Passkey ID, `{ payload }`                | `{ signature }`                               |
| `GET /api/v1/admin/apps`                   | valid admin session                                            | `AdminApplication[]`                          |
| `POST /api/v1/admin/apps`                  | generated `CreateApplication` body; valid admin session        | `Application` (new draft, initially disabled) |
| `POST /api/v1/admin/apps/{id}/enable`      | generated path `id`; valid admin session                       | `{ ok: true }`                                |
| `POST /api/v1/admin/apps/{id}/links`       | `ApplicationLinkInput`; owner or admin                         | `ApplicationLink`; also PATCH/delete/order    |
| `GET /api/v1/admin/audit`                  | valid admin session                                            | `AuditEvent[]`                                |
| `GET /api/v1/me/onboarding`                | valid session                                                  | `Onboarding` (show, outcome, GitHub org)      |
| `PUT /api/v1/me/onboarding`                | `{ version, outcome }`; valid session                          | `Onboarding`                                  |

The audit API accepts `before=<event UUID>` to load older events. It returns up to 51 records: the dashboard displays 50 and uses the extra record to determine whether another page exists. Events are ordered by timestamp and event ID. Administrators can return to the previous page or refresh the latest events.

`User` contains `id`, `username`, `email`, `displayName`, `status` (`PENDING`, `ACTIVE`, `DISABLED`), and `roles`. `Application` contains `id`, `slug`, `name`, `description`, `category`, `type` (`BOOKMARK`, `OIDC`, `SAML`, `FORWARD_AUTH`), and `url`. Responses are checked at the browser trust boundary, including application URL schemes.

`DirectoryApplication` adds private per-user `favorite`, nullable `lastOpenedAt`, and nullable `maintenance`. `AdminApplication` extends `Application` with `enabled`, `listed`, nullable `oidcClientId`, `directoryRoles` (visibility), `roles` (SSO access), `sortOrder`, nullable `maintenance`, and `updatedAt`. `AuditEvent` contains `id`, nullable `actorId`, `action`, `targetType`, nullable `targetId`, `outcome`, and `createdAt`. The browser handles Passkey ceremonies with native WebAuthn JSON methods; the API still verifies challenges and credentials.

User updates send only changed `status` (`ACTIVE` or `DISABLED`) and/or `roles` (`member`, `admin`) from the generated OpenAPI contract. The UI requires a separate impact confirmation and never retries a failed PATCH automatically. The API decides whether email is verified and whether removing/disabling an admin would leave no active admin. A successful update revokes the target user's sessions, including the current admin's own session when self-edited. Unknown future roles are not silently overwritten by this form.

The admin application form uses `src/api/schema.gen.ts` OpenAPI request types and sends only the fields accepted by the current endpoint. Creation does not auto-enable. Enabling is a separate confirmed request, and the list is refetched after either write. BOOKMARK controls portal directory visibility only, not access to the target site. The API checks configured OIDC clients, SAML SP/issuer, or ForwardAuth gateway settings before enabling those types; a successful response does not prove an end-to-end login or route test. Management requires a valid session and admin role; the dashboard never silently retries a write.

The create/edit forms keep directory visibility and SSO access roles in separate checkbox groups. BOOKMARK shows only visibility. Changing `directoryRoles` or `listed` leaves access rules intact; each group containing an unknown future role is preserved rather than silently overwritten. Application-internal data permissions remain the destination app's responsibility.

The edit form sets or clears a maintenance notice with a required reason (up to 500 characters) and an optional alternative URL. Directory cards show the notice and a separate new-tab alternative link; the favorite button remains independently keyboard accessible. PATCH omits unchanged `maintenance`, sends `null` to clear it, or sends `{ reason, alternativeUrl }` to set it. A notice does not revoke access; disabling an SSO application remains a separate action. The server validates the alternative URL using the existing application URL policy.

The sync center uses generated `SyncOverview` and `SyncJob` contracts. `GET /api/v1/admin/sync` reads stored roster/resource observations and the latest 50 jobs; `GET /api/v1/admin/sync-jobs` remains available. Admin-only refresh requests enqueue durable work without calling providers in the request. Unconfigured sources explicitly show their configuration state. GitHub roster review opens the existing account-management flow; it does not create accounts or grant roles. See [provider inventory](../../docs/PROVIDER-INVENTORY.md).

Account/role management, infrastructure and service-status screens use the versioned API. Revoking a Passkey blocks future sign-in with that credential. Revoke existing sessions separately; the device may still display its local credential.

Server-side session, role, CSRF/origin, and resource authorization remain the API's responsibility. The frontend role check only controls navigation visibility.

Failed lazy imports can recover a changed release once per target build. Recovery fetches fresh HTML, compares the module entry and preserves the current route; it does not reload for unchanged builds, ordinary render/API failures, offline responses or maintenance. Missing assets return `Cache-Control: no-store`; successful hashed assets remain immutable. The authenticated `/api/v1/me/client-errors` endpoint records only allowlisted route/error categories, build/asset filenames, online state and a bounded browser identifier, with five reports per actor/minute. Raw errors, stacks, page content and credentials are rejected. These safeguards do not establish the cause of a physical-browser report.

After confirming the central session, the dashboard automatically resumes only a validated OIDC interaction (`VITE_OIDC_ISSUER_ORIGIN`), signed SAML request (`VITE_SAML_ISSUER_ORIGIN`), or same-origin gateway authorization continuation. Arbitrary destinations are rejected. Set the issuer origins to the actual trusted origins for deployment.

Lists use TanStack Query with a 30-second freshness window and five-minute retention for inactive queries. Revisits reuse cached data, stale lists refresh in the background, and refresh failures retain the last successful result with a notice. Successful writes invalidate queries; sign-out and session expiry clear private data. This cache stays in browser memory and is not persisted to local storage. Mailbox, filter, pagination, user and message identifiers are part of their respective query keys.

`src/components/view-transition.tsx` preserves the system pages' directional Motion: forward from the right, back from the left, and a subtle rise between siblings, with 260 ms entrances. Pass a stable `viewKey` and hierarchy `depth`; response updates must not change that key. Outgoing views become inert and leave the layout immediately, so the replacement can enter without waiting. Reduced motion skips the animation. `viewportFixed` uses opacity only for the mailbox's fixed desktop panes. A live router Outlet must set `retainExit={false}` to avoid retaining a second subscriber to the incoming route.

Pages are lazy imports in `src/app/route-components.ts`. Navigation prepares their chunks and primary reads on pointer or keyboard intent; native module caching and TanStack Query share that work with the mounted page. Clicks do not wait for these reads. The shell remains usable during a cold import or failed chunk, and replacing a lazy fallback does not replay the page entrance. Data preparation has a 15-second request deadline and never retries a write. User search and audit pagination retain previous rows while loading, with pagination disabled until the matching response arrives. Mailbox response updates do not replay the list's entrance animation or commit an extra frame of stale messages.

### Connect service labels and cross-device signing

「已設定的服務」 counts machine services. The permission to attach a gateway, an attached
hostname and unauthenticated access are three distinct facts. Only the route's access
settings establish the last one. The v1 service user count describes machine grants,
so it cannot tell who can reach a particular port. Count people and roles separately.
Show the owner port example only when the policy enables ownerAnyPort.

When waiting for a signature from another device, issue one read at a time. Cancellation,
unmount and expiry invalidate outstanding responses before they can start an upload.
