# TODO

This list tracks unfinished implementation and acceptance work. The complete product scope remains in Portal and website `REQUIREMENTS.md`; this list does not remove their requirements or turn proposed decisions into approved behavior.

## Production acceptance

- [x] Deploy website and Portal to PVE Kubernetes with separate PostgreSQL and private S3 persistence.
- [x] Use GitHub hosted Actions, frozen Bun installs, cached builds and immutable release images.
- [x] Pull release metadata with scoped Flux resources and acknowledge deployment from the local receiver.
- [x] Route both application domains through the Kubernetes Tunnel and Traefik sidecars.
- [x] Transfer hourly database and daily complete encrypted backups to NAS.
- [x] Run backup CronJobs and pre-migration backup Jobs in K3s; retire old backup timers and Actions NAS credentials.
- [x] Store the operator recovery key and English handover instructions on NAS with root-only access, outside archive retention cleanup.
- [x] Restore the migration databases and private object storage; verify database counts and the initial decrypted backup checksums.
- [x] Configure production GitHub and Discord OAuth clients and exact callbacks.
- [ ] Have each account owner verify their Portal email and complete optional provider linking; inspect real provider callback results.
- [ ] Accept real catch-all delivery, attachments and received-message SPF/DKIM/DMARC alignment.
- [ ] Assign the first personal/shared mailbox addresses, owners and ACLs explicitly.
- [ ] Store an independent offline recovery key and perform a complete isolated recovery exercise.

## Identity and account security

- [ ] Implement verified email changes, old-address notification and account recovery.
- [x] Restrict administrator MFA resets to a five-minute recovery-only session until re-enrollment.
- [ ] Accept real browser Passkey, authenticator and recovery flows, including revoked accounts and sessions.
- [ ] Decide and implement refresh-token rotation/reuse behavior, including concurrent refresh and lost responses.
- [ ] Verify two real SAML service providers and decide/implement SAML single logout.
- [ ] Measure revocation behavior across real OIDC, SAML, gateway and application sessions.
- [ ] Complete threat-model review, resource-abuse controls, security assessment and dependency/container review.

## Website and notifications

- [ ] Implement durable mail outbox delivery, bounded retries, uncertain-result handling and website notification email worker.
- [ ] Complete booking rescheduling, recurrence/exceptions, all-day/time-zone cases and conflict acceptance.
- [ ] Complete content media library, version restore, review/revision workflows and approved member customization.
- [ ] Accept editor/content-type permissions, attachment privacy and public/private cache boundaries in production.
- [ ] Add appropriate search indexing and shared entry-point rate limits for expected data size.
- [ ] Accept public SEO, sharing images, accessibility, reduced motion and real-device performance.

## Infrastructure and integrations

- [x] Add local per-client default-on PKCE policy and NAS account/password APIs with generated dashboard contracts.
- [x] Create the dedicated NAS member group while preserving existing users and administrator membership.
- [x] Verify DSM Core session transport, approve the dedicated connector administrator, and rotate its credential through validated HTTPS.
- [ ] Confirm member shared-folder ACLs; creating a group does not override permissions inherited through `users`.
- [x] Verify the isolated member account can authenticate to its own SMB home; restore its disabled state without touching existing files.
- [ ] Accept real DSM OIDC and effective shared-folder access, then enable the NAS integration. See [DSM integration](docs/NAS-DSM.md).

- [ ] Add external health, backup-age, disk-space and PVE thin-pool data/metadata alerts.
- [ ] Plan a second independent service node and failure recovery; current workloads share one control-plane VM.
- [ ] Add an off-site recovery copy; current NAS backups are in the same laboratory.
- [x] Reuse durable provider jobs for Portal-to-GitHub members/admin Team grants and Cloudflare resource observations.
- [x] Create dedicated Members-write GitHub App and permanent read-only Cloudflare credential; approve a 15-minute cadence and verify live credential scopes.
- [x] Install provider credentials in the production Secret and private recovery manifest, preserving other runtime keys.
- [x] Verify successful scheduled GitHub membership and Cloudflare inventory jobs in production, with the next attempts fifteen minutes later.
- [ ] Accept a real Portal-owned GitHub invitation and managed Team grant, including owner acceptance and managed-only removal.
- [ ] Add an operator workflow for ambiguous GitHub additions; current jobs fail closed and preserve uncertain grants for review.
- [ ] Complete approved DNS/proxy configuration publication with validation, conflict detection and rollback.
- [ ] Confirm remaining organization/team mappings, provider permissions and unapproved deployment/security policies before implementation.

## UI acceptance

- [x] Fix menu clipping and timing in desktop/mobile browser viewports, preserving the shared desktop transition and homepage scrollbar space.
- [x] Unify public footers and publish the contact email address.
- [x] Provide SVG/PNG marks, lockups and small icons for light/dark/lime backgrounds, light/dark MP4 animation and six downloadable animation stages.
- [x] Preserve the paused dark animation when switching backgrounds; verify production downloads against the release files.
- [ ] Verify search keyboard positioning and caret behavior on a physical iPhone.
- [ ] Accept menu navigation, viewport changes and deep-scroll transitions on physical devices.
- [ ] Keep production screens free of sample data and implementation placeholders.
- [ ] Identify the reported iPhone account/security route error using bounded route diagnostics; accept the fix on the affected physical browser.
