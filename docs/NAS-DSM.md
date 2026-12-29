# Synology DSM integration

## Production checkpoint and pending changes

The Portal v0.1.15 rollout established the initial integration through Flux. Production NAS connection settings are installed in the backend Secret and validated through private HTTPS with the NAS CA and hostname validation. DSM OIDC is enabled; normal local sign-in remains available and default SSO sign-in remains off. No existing NAS account is automatically adopted.

The NAS runs DSM 7.3.2 build 86009 update 4. The approved dedicated `hsulab_portal_api` administrator connector is retained. The first explicitly approved assignment is Portal `nm6154041` to a new NAS administrator, `hsu_nm6154041_00aa720c` (UID 1033). A real Safari OIDC round trip returned to the DSM desktop and its first-login security prompt displayed the owner's configured email. DSM's authorization request omitted PKCE, so only the confidential `hsulab-nas` client has `pkceRequired=false`; the exact HTTPS callback, Client Secret and RS256 signing remain required. Existing issuer signing keys and other clients are preserved. DSM's optional Adaptive MFA enrollment is left to the account owner.

Post-change reads confirmed all seven original account UIDs, original administrators and seven shared folders were preserved. A read-only check on 2026-11-08 found the old isolated probe absent; this work does not recreate it. No existing NAS password, shared-folder ACL or data was changed. Effective member folder access remains pending: the approved policy is personal `home` plus `hsulab-assets` read/write, applied only to the new `hsulab_members` group. Do not claim that policy is live until isolated-member acceptance passes. Never recursively rewrite permissions, adopt existing accounts or delete their data.

## OIDC configuration

1. Register a dedicated confidential OIDC application with client ID `hsulab-nas`, exact redirect URIs `https://direct-nas.hsulab.net/` and `https://nas.hsulab.net/`, and scopes `openid profile email`.
2. Keep PKCE required unless the actual DSM authorization request omits PKCE. A compatibility exception is available per confidential HTTPS client; other clients keep their own default-on policy.
3. Choose a signing algorithm supported by DSM. RS256 requires a matching RSA key in the issuer's JWKS. Preserve existing signing keys when adding a new key.
4. In DSM, select the generic OIDC profile. Use issuer `https://portal.hsulab.net`, discovery `https://portal.hsulab.net/.well-known/openid-configuration`, the dedicated client ID/secret, the exact callbacks above, `openid profile email`, username claim `preferred_username`, and allow local accounts. DSM 7.3.2 rejects the deprecated `/webman/login.cgi` callback.
5. Preserve normal DSM login and leave default SSO login off during acceptance. Verify a complete code/token/UserInfo flow for a newly provisioned account before enabling the application and SSO.

DSM SSO needs a full browser. The sign-in popup uses `window.open` and returns to its opener with `window.opener.postMessage`. The iOS and iPadOS home-screen Portal hands external app launches to Safari so DSM can complete that exchange.

DSM selects the OIDC callback by `Host`. Drive and Photos launch paths lose that value, so DSM falls back to the **last** entry of `oidc_redirect_uri`. Keep the list in this order: `https://direct-nas.hsulab.net/,https://nas.hsulab.net/`. Recheck the order and test DSM, Drive and Photos after any DSM SSO settings edit. The previous configuration is backed up on the NAS at `/root/oidc.conf.bak-20261210`.

The NAS app (slug `nas`, client `NAS_OIDC_CLIENT_ID`) is created with **需要 NAS 帳號** on. An administrator can turn the same setting on for another OIDC app (its 存取 settings in 管理主控台), for example a service that signs in with the NAS username. Only those apps receive the bound NAS username as `preferred_username`, and the app list shows them only to people with an active NAS binding. Their immutable `sub` remains the Portal UUID. Both consent and token issuance require an active Portal user, application access role and active NAS binding with a recorded NAS UID. No existing NAS account is adopted based on username or email.

OIDC authenticates browser access to DSM. SMB still uses a separate NAS password over the laboratory network or approved VPN. A Tunnel is not an SMB endpoint.

## Accounts and permissions

- **System → NAS** shows the NAS single sign-on application (created and enabled only from this page; it is never added or deleted in the application directory), the fixed tier → DSM group mapping with account counts, and the connector account name. The mapping is defined once as `nasGroups` in `apps/api/src/features/nas/accounts.ts`.
- **Accounts and roles → NAS access:** create or edit a Portal account with no NAS access (the default), NAS member or NAS administrator. These are independent permissions; a Portal administrator never implicitly becomes a NAS administrator. **System → NAS** displays synchronization results and the shared SSO configuration, without a separate manual account-creation workflow.
- Account names contain a mutable, normalized Portal username prefix and a retained eight-hex suffix. Renaming the Portal username queues a DSM rename that preserves the stored suffix and NAS UID. The suffix is a display discriminator, never an ownership credential: every operation verifies the full Portal UUID, stored NAS UID and origin marker. A lost rename response is recovered by verifying the target against that same UID and marker; a collision fails closed.
- New accounts receive an undisclosed random password and start disabled. The connector verifies the selected group before enabling them. Members use `hsulab_members`; administrators use `administrators`. Other group memberships are preserved.
- Privilege changes disable the NAS account first. A failed or uncertain operation is visible as `ERROR`, blocks new Portal OIDC grants and can be retried with the current version. Retry can recover an account created by an earlier interrupted operation only when its origin/user marker matches.
- Disable retains the NAS account, UID, home folder and files, while removing membership from the two managed groups. Only deleting the Portal member deletes their NAS account (see below); arbitrary group deletion and existing-account adoption are unavailable.
- Shared-folder ACLs are managed in DSM. The mandatory `users` group also affects effective permission. Creating `hsulab_members` alone does not establish a deny-all policy. Confirm member folder access before provisioning the first real member; do not grant access to all users' `homes`, service storage or backup folders implicitly.
- Central disablement or removing NAS access immediately blocks new Portal NAS grants and password operations. The reconciler disables the managed DSM account and removes its two managed memberships. DSM determines when existing browser/SMB connections end; this integration does not claim global instant logout.

## Automatic reconciliation (implemented locally; production activation pending)

Set `NAS_SYNC_ENABLED=true` only after reviewing the production rename/permission preview and accepting effective member folder permissions. Its default is false, independently of whether the connector is configured. Existing confirmed ACTIVE/DISABLED bindings are copied into the desired-access fields by an additive migration; legacy ERROR operations are left for administrator review. No original NAS account is adopted.

The API process wakes on assignment changes and checks for due work every minute, or every 15 seconds while the listener is down. It reads 50 assignments at a time and shares one DSM sign-in per pass. Accounts awaiting email activation are provisioned only after verification. A per-user lease protects account changes. Failures retry after 1, 5, 15 and then 60 minutes. A failed routine check that has not changed the account leaves it usable. Its failure code is recorded in the nas.sync audit log.

After three consecutive failures, a DSM timeout opens one 「NAS 回應逾時」 incident per eligible IT recipient. The inbox count changes as accounts recover. When all affected accounts leave retry, the same item shows 「NAS 回應已恢復」 with the peak count. Resolution preserves read and archive state and does not send another push or email. A later outage opens a new incident. Existing individual timeout notices are marked recovered only if a later DSM verification is recorded. Other account-specific failures and deletion alerts remain separate.


Before the first remote create, a separate transaction commits a `NasAccount` reservation under the same per-user advisory and User row locks. It performs no DSM writes. The remote phase reacquires those locks and rechecks current policy, so an audit failure or database rollback cannot erase the ownership intent needed for later revocation.

When the recorded NAS name is missing, recovery reads one complete `SYNO.Core.User.list` v1 response, capped at 1,000 local users. A larger reported total or incomplete result fails closed with `nas_account_recovery_incomplete`; it does not create or modify an account from partial results. Larger directories require a reviewed bounded-pagination change. Recovery requires a unique exact full origin/UUID marker and the reserved eight-hex suffix; a recorded UID must also match. With no recorded UID, only the current origin marker is accepted, never the legacy marker. The candidate is fetched again and its UID and full marker must still match before any mutation. The recovered name and UID support both activation and revocation, including repeated remote successes followed by database rollbacks.

The worker sends no invitations and never deletes a shared-folder ACL. It deletes a NAS account and moves its home directory only when the Portal member is deleted (next section); disabling or removing NAS access never does. Rollout must verify same-UID rename and SMB access on an explicitly approved isolated account before changing existing users. Back up before migration and keep the production flag disabled until that acceptance is complete.

## Deleting a member (2026-12-08)

Deleting a Portal member (成員 › 刪除成員, `POST /api/v1/admin/users/{id}/delete`) deletes their Portal-managed NAS account too. Disabling a member does not.

- The deletion review names the NAS account and its home folder. The Portal deletion commits at once; the NAS work runs afterwards in the NAS job, so an unreachable NAS never delays or blocks it.
- The same transaction writes a `NasDeletion` row (deleted user's UUID, NAS username and UID, the administrator) and removes the `NasAccount` binding and password vault. The row has no foreign key, so it outlives the user. A reconciliation lease still held on the account delays the deletion until it expires.
- The job proves ownership with `assertOwnership` (the `hsu_` name, the full origin/UUID marker and the recorded UID; a lost rename is followed only by marker, UID and suffix). An account it cannot prove is never changed; the row fails with `nas_account_not_owned` and administrators are alerted. An account already gone is recorded as `absent`.
- Steps, each safe to repeat: set the account expired; move `/homes/<name>` with File Station `CopyMove` (`remove_src`) into `NAS_DELETED_HOMES_FOLDER/<name>-<yyyymmdd>/`; check the source is gone and the copy exists; re-read and re-check ownership; record `deleteSentAt`; `SYNO.Core.User delete`; verify the account no longer exists. A long move is polled on later passes and is not counted as a failure.
- `NAS_DELETED_HOMES_FOLDER` must be a folder inside an administrators-only shared folder (for example `/admin/portal-deleted-homes`), never under `homes`. While it is unset, deletions wait with `nas_backup_folder_not_configured`. Portal changes no shared-folder ACL; confirm the share's permissions in DSM before setting it.
- Backups are removed 30 days after the account was deleted (`SYNO.FileStation.Delete`, recursive), only for a path the job created (`<folder>/hsu_…_<suffix>-<yyyymmdd>`).
- Failures retry after 1, 5, 15 and then 60 minutes. After three consecutive failures administrators receive 「NAS 帳號刪除失敗」 once per deletion. Audit actions: `user.delete.nas_queued`, `nas.account_delete` (result, UID, backup path and removal date) and `nas.home_backup_remove`; none contains a password or DSM session.
- Like reconciliation, the job runs only with `NAS_SYNC_ENABLED=true`.

The File Station calls (`List.getinfo`, `CreateFolder.create`, `CopyMove.start/status`, `Delete.start/status`, version 1) and `SYNO.Core.User delete` with `name=["<name>"]` are tested against a mock DSM only. Before enabling, verify them on an explicitly approved isolated account, including that the connector account can read `homes` and write the backup folder.

## Folder list (NAS)

`GET /api/v1/me/nas/folders` lists what the caller can open over SMB, for the folder list and the per-folder guide (`/nas/folders/<name>`). It needs the caller's own `ACTIVE` binding with a matching tier, answers for nobody else and writes nothing to the NAS.

- After the same ownership check as a password change, the server reads `SYNO.Core.Share.Permission` `list_by_user` v1 (`name`, `user_group_type=local_user`, `offset`, `limit`; all pages) and `SYNO.Core.Share` `list` v1 (`shareType=all`, `additional=["hidden"]`) for the descriptions. Both were read on DSM 7.3.2.
- The right (`effectiveAccess` in `folders.ts`): deny wins; then the person's own entry; without one (every flag false) `inherit`, the groups' right (`rw`, `ro`, `-` for none). An entry that is both writable and read-only counts as read-only. Not checked on the NAS: a person's own entry that disagrees with a group's (own read-only with a read-write group, or own read-write with a denied group), where DSM may combine the two differently.
- A custom right (`is_custom`, or `inherit: "cu"`) or an unknown `inherit` value may hold a deny, so the folder is left out, even beside an ordinary entry of the person's own, rather than shown with a guessed right. Someone with only a custom ACL on a folder does not see it here; give them, or their group, an ordinary right in DSM.
- `homes` is never listed. The person's own `home` always comes first, read-write. Hidden shares, shares without details and folders the person cannot open are dropped on the server, so their names never reach the browser. The answer holds only name, description and `READ_WRITE` or `READ_ONLY`.
- An answer is kept in memory for one minute per binding and API process, so a change in DSM shows within about a minute. The binding is read from the database before the cache, so a disabled account gets 403 at once. Failures are not kept. A reader waits at most 15 seconds, then gets `nas_timeout`; the read goes on and a retry joins it. A read that reaches DSM counts toward the `nas-request` limit (12 a minute per person).
- The folder page offers one connection selector. On Windows, macOS and Linux it defaults to HsuLab Connect when the NAS identified by `GET /me/nas` (`connectMachineId`, from `NAS_CONNECT_MACHINE_ID`) has a TCP 445 grant for the caller. All three systems start with the full Connect hostname. If the network snapshot includes a valid Mesh IPv4 address, members can switch to it without changing networks. This also supports older Windows clients and computers with a conflicting DNS policy. Computers that still need to join or confirm see that step first. Automatic mounting with `hsulab connect smb setup` is optional.
- Selecting the laboratory network or VPN switches the same address and opening instructions to the host of `NAS_API_ORIGIN`. This is the default on phones and tablets and the fallback without a Connect share or when the query fails. The dashboard builds `smb://` and `\\host\share` in `features/nas/smb.ts`, which gives no address for a name with separators, reserved or control characters. The folder description in DSM is the text members read, so keep it short.
- Folders that DSM and its packages make (`docker`, `web`, `web_packages`, `photo`, `NetBackup` and the like; `PACKAGE_FOLDERS` in `features/nas/folders.tsx`) are listed last, behind 「顯示系統資料夾」.

## Accounts by machine

`GET /api/v1/me/machine-accounts/{machineId}` tells the signed-in person (browser or full CLI session) which of their accounts on a HsuLab Connect machine Portal manages. The answer is generic (`service`, `username`, `passwordUrl`, `folders`); the lab NAS is the only provider.

- It matches when the machine ID equals `NAS_CONNECT_MACHINE_ID` and the caller's own binding is `ACTIVE` with a matching tier. Any other machine, an unset value and every other binding give `{"accounts":[]}`.
- `folders` comes from the folder list above, with the same cache and limit. It is `null` when the NAS does not answer in time, answers with an error, or the caller is over the limit. When the NAS says the account is expired or is not the bound one, the list of accounts is empty.
- `passwordUrl` is `/nas` on `PUBLIC_ORIGIN`.

`NAS_CONNECT_MACHINE_ID` is optional and must be a UUID. In production, add it to `portal-runtime` with the other `NAS_*` values and restart `deployment/portal`.

## Passwords and transport

**NAS** (`/nas`) displays the current NAS username and personal NAS password setting (the same password signs in to SMB, DSM and Synology apps without single sign-on). The username follows Portal renames while its suffix and NAS UID remain bound to the same account. Password changes require recent identity verification, an active owned binding, a matching version and a per-user database-backed request budget. Only the account owner can set this password.

Passwords require at least 16 characters, at most 127 UTF-8 bytes, no control characters, DSM strength score 4, at least 60 bits of estimated entropy, no matching account/name/email components, and the NAS's own password policy. Estimates cannot prove a password is unguessable. The browser can generate 256 random bits using Web Crypto; store the result in a password manager. Estimates are checked again on the server, including when the UI is bypassed. Global DSM password policy is unchanged.

Normal user password writes use authenticated HTTPS POST bodies. Passwords are never placed in query strings. Passwords and DSM session IDs are never persisted in Portal records, audit details or error responses. DSM Core requires SID and SynoToken query parameters because it authenticates before parsing POST fields; the connector uses validated private HTTPS and never logs request URLs. Strength checks are same-origin authenticated API calls, not public password-checking endpoints.

If DSM's password-write response is lost, the result is marked uncertain rather than failed. The binding version advances, the previous confirmed password timestamp is retained, and the user is told to preserve the new password and verify it or set a fresh one. A confirmed password update clears this warning.

The production backend uses the following private connection settings:

```dotenv
NAS_OIDC_CLIENT_ID=hsulab-nas
NAS_API_ORIGIN=https://10.70.0.46:5001
NAS_API_USERNAME=hsulab_portal_api
NAS_API_PASSWORD=<server-only random credential>
NAS_API_CA_PEM=<SSH-verified NAS CA PEM, with escaped newlines>
NAS_API_SERVERNAME=synology
NAS_CONNECT_MACHINE_ID=<the NAS's HsuLab Connect machine UUID; optional, not a secret>
```

Use the deployment secret store; never commit credentials. `synology` is the name on this NAS's private certificate. The connector validates the TLS chain and hostname using the verified NAS CA, retains certificate expiration checks and never disables certificate validation. Re-verify a CA change through the trusted administrative path. No public DSM API port or new Tunnel route is required.

The Portal NetworkPolicy now includes private egress to `10.70.0.46/32` on TCP 5001. This was a targeted additive change, preserving all previous rules and updating the private recovery manifest. It does not expose a public management port. Do not reapply the initial cluster manifest over running images, secrets or Tunnel configuration.

DSM Core user/group APIs are installed, versioned interfaces inspected on this NAS, rather than a guaranteed stable public provisioning API. Before a DSM upgrade, recheck the request/response contracts on an isolated account. Provider errors, HTTP failures, response limits and timeouts are surfaced as bounded error codes.

## Acceptance and rollback

- Verify the dedicated connector's minimum effective privilege, rotate its bootstrap credential over HTTPS and restrict its use to the backend. Avoid using an operator's account password.
- Verify the actual authorization request, callback, token authentication method and ID token signature, including the default-on PKCE policy and the explicit compatibility exception.
- Test create, member/admin assignment, downgrade, disable and password changes on a newly created account only. Confirm original account UIDs, administrator membership and ACLs remain unchanged.
- Verify SMB authentication and personal `home` isolation over the private network, and explicitly approve member shared-folder ACLs.
- Test stale edits, failed operations, recent verification, unauthorized requests and secret-free audit records.
- Before release, take the existing encrypted backup, apply the additive migration and deploy immutable images using the documented release receiver. Do not release concurrent application UI changes without a completed review.
- Rollback leaves normal DSM login available: turn off only the new OIDC profile/client, disable the dedicated connector and newly managed accounts, and retain the additive binding table and all NAS files. Restore neither original users nor shared ACLs because this integration does not replace them.
