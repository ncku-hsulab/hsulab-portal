# Synology DSM integration

## Current state

Portal v0.1.12 deploys per-application PKCE policy, a DSM-specific OIDC username binding, NAS account administration and personal SMB password management, with additive database migrations. The production NAS connection remains unconfigured and provisioning is disabled; DSM SSO also remains disabled until acceptance.

The NAS runs DSM 7.3.2 build 86009 update 4. Its existing `administrators` group is retained; `hsulab_members` was created without changing existing group members or shared-folder ACLs. The user approved the dedicated `hsulab_portal_api` connector in `administrators` after the installed DSM API rejected delegated-only login with error 402. Its bootstrap password was rotated through validated HTTPS, and authenticated Core user/share reads passed. Original administrator membership and account UIDs are preserved. The previously created isolated probe passed member/admin assignment, downgrade, strong-password setting and disable. Native SMB authenticated successfully into its own `home`, without listing, reading or writing existing files. Its original description and disabled state were restored, and the original administrator baseline remained intact. A member HTTP Auth request still returned 402; browser OIDC and effective shared-folder permissions remain pending. Production NAS credentials and provisioning remain disabled until acceptance.

A fresh read confirmed all seven original accounts and seven shared folders remain present and the known original administrator UIDs are unchanged. The user's preservation boundary includes existing files, folders, applications and ACL entries. The proposed permission additions target only the new `hsulab_members` group and await the concrete browser confirmation. No recursive permission rewrite, account adoption or deletion is permitted.

## OIDC configuration

1. Register a dedicated confidential OIDC application with client ID `hsulab-nas`, exact redirect URI `https://nas.hsulab.net/`, and scopes `openid profile email`.
2. Keep PKCE required unless the actual DSM authorization request omits PKCE. A compatibility exception is available per confidential HTTPS client; other clients keep their own default-on policy.
3. Choose a signing algorithm supported by DSM. RS256 requires a matching RSA key in the issuer's JWKS. Preserve existing signing keys when adding a new key.
4. In DSM, select the generic OIDC profile. Use issuer `https://protal.hsulab.net`, discovery `https://protal.hsulab.net/.well-known/openid-configuration`, the dedicated client ID/secret, the exact callback above, `openid profile email`, username claim `preferred_username`, and allow local accounts. DSM 7.3.2 rejects the deprecated `/webman/login.cgi` callback.
5. Preserve normal DSM login and leave default SSO login off during acceptance. Verify a complete code/token/UserInfo flow for a newly provisioned account before enabling the application and SSO.

Only the client selected by `NAS_OIDC_CLIENT_ID` receives the bound NAS username as `preferred_username`. Its immutable `sub` remains the Portal UUID. Both consent and token issuance require an active Portal user, application access role and active NAS binding with a recorded NAS UID. No existing NAS account is adopted based on username or email.

OIDC authenticates browser access to DSM. SMB still uses a separate NAS password over the laboratory network or approved VPN. A Tunnel is not an SMB endpoint.

## Accounts and permissions

- **System → NAS** shows the NAS single sign-on application (created and enabled only from this page; it is never added or deleted in the application directory), the fixed tier → DSM group mapping with account counts, and the connector account name. The mapping is defined once as `nasGroups` in `apps/api/src/features/nas/accounts.ts`.
- **System → NAS account management:** select an active Portal user and explicitly assign NAS member or administrator access. Portal administrator status never automatically grants NAS administrator access.
- Account names include a readable Portal username fragment and an origin/user-specific suffix. Development and production receive different names. A description marker and the recorded NAS UID are verified before any write; rename, UID reuse or a foreign description fails closed.
- New accounts receive an undisclosed random password and start disabled. The connector verifies the selected group before enabling them. Members use `hsulab_members`; administrators use `administrators`. Other group memberships are preserved.
- Privilege changes disable the NAS account first. A failed or uncertain operation is visible as `ERROR`, blocks new Portal OIDC grants and can be retried with the current version. Retry can recover an account created by an earlier interrupted operation only when its origin/user marker matches.
- Disable retains the NAS account, UID, home folder and files, while removing membership from the two managed groups. Physical deletion, arbitrary group deletion, existing-account adoption and automatic username changes are intentionally unavailable.
- Shared-folder ACLs are managed in DSM. The mandatory `users` group also affects effective permission. Creating `hsulab_members` alone does not establish a deny-all policy. Confirm member folder access before provisioning the first real member; do not grant access to all users' `homes`, service storage or backup folders implicitly.
- Central account disable blocks new Portal grants. It does not by itself end existing DSM/SMB sessions or disable the NAS password: also disable NAS access explicitly. DSM determines when existing connections end; this integration does not claim global instant logout.

## Passwords and transport

**My account → NAS account** provides the stable NAS username and personal SMB password setting. Changes require recent identity verification, an active owned binding, a matching version and a per-user database-backed request budget. Only the account owner can set this password.

Passwords require at least 16 characters, at most 127 UTF-8 bytes, no control characters, DSM strength score 4, at least 60 bits of estimated entropy, no matching account/name/email components, and the NAS's own password policy. Estimates cannot prove a password is unguessable. The browser can generate 256 random bits using Web Crypto; store the result in a password manager. Estimates are checked again on the server, including when the UI is bypassed. Global DSM password policy is unchanged.

Normal user password writes use authenticated HTTPS POST bodies. Passwords are never placed in query strings. Passwords and DSM session IDs are never persisted in Portal records, audit details or error responses. DSM Core requires SID and SynoToken query parameters because it authenticates before parsing POST fields; the connector uses validated private HTTPS and never logs request URLs. Strength checks are same-origin authenticated API calls, not public password-checking endpoints.

If DSM's password-write response is lost, the result is marked uncertain rather than failed. The binding version advances, the previous confirmed password timestamp is retained, and the user is told to preserve the new password and verify it or set a fresh one. A confirmed password update clears this warning.

Configure the complete connection only after acceptance:

```dotenv
NAS_OIDC_CLIENT_ID=hsulab-nas
NAS_API_ORIGIN=https://10.70.0.46:5001
NAS_API_USERNAME=hsulab_portal_api
NAS_API_PASSWORD=<server-only random credential>
NAS_API_CA_PEM=<SSH-verified NAS CA PEM, with escaped newlines>
NAS_API_SERVERNAME=synology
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
