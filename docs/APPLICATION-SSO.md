# Application SSO configuration

Administrators can register OIDC clients and SAML service providers in **Application directory → Add application**. New applications remain disabled until configured and explicitly enabled. Opening an application, or editing its directory details, provides **SSO settings and credentials** for later configuration changes.

This panel manages Portal authentication settings only. NAS account provisioning and SMB password management live in a separate [DSM integration](NAS-DSM.md); editing an application's SSO settings never modifies NAS accounts or files.

## OIDC

1. Choose OIDC, enter the application's actual redirect URI, and select its client authentication method. HTTPS callbacks must match exactly; HTTP is limited to loopback development. Wildcards and embedded credentials are rejected.
2. Leave Client ID empty to generate a dedicated identifier, or provide the intended identifier explicitly. The identifier and protocol type are immutable after creation.
3. Save the application. Copy the issuer, discovery URL, public JWKS URL, Client ID, allowed scopes, signing algorithm, callback URLs and client authentication method from its SSO panel.
4. Confidential clients use **Verify identity and view secret**. Configure that secret in the relying party's backend. Public clients use PKCE without a secret and cannot receive refresh tokens.
5. Configure the relying party, enable the application, and verify its actual authorization flow with an authorized account.

All OIDC clients use Authorization Code. PKCE S256 is enabled by default and strongly recommended; administrators can disable it per confidential client with exact HTTPS callbacks for compatibility. Public clients always require PKCE. An omitted setting keeps PKCE required, including existing database records and deployment clients. The `profile` scope supplies `preferred_username`; `sub` remains the immutable Portal user ID. Selecting RS256 requires an RSA signing key in the identity service's configured JWKS; ES256 requires an EC key. The UI does not create or export global OIDC signing private keys.

For DSM, use the callback shown by its own SSO settings. This installation's DSM 7.3.2 rejects the deprecated `/webman/login.cgi` callback; configure `https://nas.hsulab.net/` and verify the actual authorization request. An existing DSM account must match the selected username claim. Verify the installed DSM client's PKCE and client authentication behavior before enabling SSO; generic protocol checks do not establish DSM compatibility. Keep ordinary DSM login available during rollout.

## SAML

1. Export the relying party's SP metadata XML and import it when registering the application.
2. Choose the NameID value: immutable Portal subject, username, or email. Enable assertion encryption only when the SP metadata includes an encryption certificate.
3. Download the application's IdP metadata and public PEM certificate, or copy its Entity ID and HTTP-Redirect SSO URL into the relying party.
4. Configure the relying party to trust that certificate, enable the application, and verify a signed login request and response.

New applications receive an individual RSA-3072 signing key and a self-signed certificate valid for 365 days. The panel shows its SHA-256 fingerprint and expiration date. Private keys remain encrypted on the backend and are not downloadable. SAML uses public certificates rather than OIDC client secrets.

SP metadata must contain one SP entity, signed AuthnRequests, a signing certificate with an RSA key of at least 2048 bits, and one exact HTTPS HTTP-POST ACS (loopback HTTP is permitted for development). External entities and DTDs are rejected; imported metadata does not trigger network discovery. Requests use HTTP-Redirect and RSA-SHA256; responses use HTTP-POST. SAML Single Logout is not implemented.

Some DSM configurations may not provide signed AuthnRequests. Check the installed DSM's capabilities before choosing SAML; the Portal does not silently relax signature validation for compatibility.

## Secrets, rotation and revocation

- Configuration reads contain no plaintext secrets or signing private keys. Secret reveal and credential changes require an active `admin` session, same-origin requests, and identity verification within five minutes. The dashboard uses the existing re-verification dialog when needed.
- Confidential OIDC secrets can be viewed again through an audited backend request. Plaintext is held only in the open component, hidden after 60 seconds or when the window loses focus, and excluded from Query caches, persistent browser storage, URLs and audit details. Clipboard contents are outside that automatic cleanup.
- Rotation replaces the credential immediately. Update the relying party with the new secret or certificate; there is no overlap period. Only the selected application changes. Previously issued OIDC artifacts fail their configuration-version check; ongoing requests are bound to the version they observed.
- Revocation removes private material, disables the application, blocks new authentication and stops managed metadata from being served. It does not terminate sessions already owned by another application or remove NAS accounts. Previously issued signed ID tokens remain verifiable until their expiration; the relying party must enforce its own session lifecycle.
- To recover after revocation, generate a new credential, update the relying party, then explicitly enable the application. Editing and saving configuration can also generate missing private material, but never automatically enables a revoked application.
- Sensitive operations are limited to ten per administrator per minute across API replicas. Configuration writes use a version and an application-specific database lock; stale edits return `409 sso_version_conflict`. SAML changes cancel pending requests for that application.

## Runtime, legacy clients and deployment

Apply the additive `20261007150000_application_sso` migration and regenerate Prisma before starting the updated API. The new table stores settings and encrypted private material; existing application records and NAS data are preserved.

`OIDC_STORAGE_KEY` must decode to 32 bytes. An application-specific key is derived with HKDF-SHA256 and used with AES-256-GCM. Preserve this root key with encrypted recovery material alongside database backups; restoring the database alone does not recover secrets. Changing the root key requires deliberate re-encryption or rotation of all affected credentials and OIDC artifacts.

OIDC still requires the configured issuer, cookie keys and signing JWKS. The SAML listener uses `SAML_ISSUER`, falling back to `OIDC_ISSUER` when started by the server. The existing API runtime includes OpenSSL and the XML schema validator. Production ingress already routes `/metadata/` and `/sso/` to the SAML listener; no NAS or tunnel reconfiguration is part of this feature.

SAML service providers exist only as application settings; there is no deployment-wide SP list or signing key. Keep imported SP metadata under the dashboard's 12,000-character limit. Existing `OIDC_CLIENTS_JSON` entries remain the fallback until that application is saved through the UI. First save preserves the existing secret unless rotation is requested. Other clients are not migrated automatically. Saving a managed application's settings supersedes its deployment configuration; revocation cannot fall back to the old deployment credential.

This implementation is local and has not been released. DSM interoperability and NAS account provisioning remain separate acceptance work.

## Targeted verification

Use the committed Bun and Node versions. The integration check refuses non-loopback database endpoints and requires an isolated `portal_sso_test` database with committed migrations applied:

```sh
mise exec -- node --env-file=.env.local apps/api/test/application-sso.integration.ts
```

It checks authorization and recent verification, same-origin protection, encrypted storage, absence of secrets in lists and audits, version conflicts, runtime client rotation and revocation, concurrent credential changes, unaffected legacy clients, and a signed managed SAML round trip. It cleans up only the records it creates. CI creates the isolated database and runs this check automatically.

## TODO

- Verify DSM's actual redirect URI, PKCE support and signed-request capabilities before applying SSO settings to the NAS.
- Verify the dashboard visually on desktop and mobile after the browser connection is available.
- Evaluate certificate-expiry notifications when operational alerting is configured.
- Design NAS account provisioning and SMB password management separately, preserving existing local accounts and permissions.
