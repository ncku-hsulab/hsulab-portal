# Account lifecycle rollout

## Scope

Self-service and administrator username edits preserve the Portal user UUID,
identity links and sessions. NAS permissions are independent of Portal roles:
none (the default), member, or NAS administrator. Desired access is saved with
the account; no separate manual provisioning action is required.

An application using a username as its SAML NameID must complete an explicit
identity migration before username edits are allowed: while one is configured,
renames answer `409 username_saml_identity_in_use`. The 2026-11-08 read-only
production check found no configured SAML applications.

### The old username (decided 2026-12-10, issue #4)

A rename releases the old username at once: anyone may take it next, with no
reservation period. The owner accepted these risks:

- **SSH default account.** Connect's same-name default (PROTOCOL.md 12.5) logs a
  person with SSH access into the local account named after their *current*
  Portal username. After a rename, the person's default moves to the new name;
  whoever takes the old name later gets the old local account (and its home) by
  default on machines where they have SSH access. `ssh.accountMap` entries are
  keyed by user ID and are unaffected. Map the old account explicitly, or remove
  it, when a member with machine access renames.
- **Apps keyed by username.** Apps that match people by `preferred_username`
  rather than `sub`, such as the PBS users added by hand for `pbs-sso`, follow
  the name: the next holder of the old name becomes that app user. Rename or
  remove the app user when its owner renames.

What stays: the user ID, sessions, linked sign-in methods, Passkeys and the
personal address prefix (個人網址 changes only when the member changes it). The
NAS account is renamed in place with the same UID, and the Connect directory and
the gateway identity pick up the new name when the User change wakes them.

Website draft and member deletion changes are in the separate website feature
branch. They do not delete Portal or NAS users. Deleting a Portal member
(2026-12-08) is a Portal feature: it deletes their Portal-managed NAS account
after backing up the home folder; see `docs/NAS-DSM.md` › Deleting a member.

## Deployment order

1. Review the two feature branches independently of unrelated working-tree
   changes. Require CI for the exact commits and use the normal release scripts.
2. Keep `NAS_SYNC_ENABLED=false`. No new NAS credential is needed; reuse the
   existing backend-only `NAS_API_*` settings and private TLS validation.
3. Obtain a successful encrypted recovery backup through the existing K3s
   release procedure before applying `202611080001_nas_desired_access`.
   This additive migration preserves confirmed assignments; uncertain old
   operations require administrator review.
4. Deploy matching API and Dashboard images and verify account reads, recent
   verification, username edits, concurrent-change handling and existing SSO.
5. Before activating NAS writes, approve an isolated real-NAS acceptance account
   and verify same-UID rename, password/SMB access, member home isolation,
   `hsulab-assets` access, downgrade and disable. Preserve original accounts,
   groups, shared-folder ACLs and files. A mock DSM test is not this acceptance.
6. Review the live assignment/rename preview again, then explicitly authorize
   `NAS_SYNC_ENABLED=true`. Monitor synchronization status and audit results.
   Pending Portal accounts are provisioned only after verified activation.

The read-only 2026-11-08 preview found two ACTIVE managed administrator bindings:
`nm6154041` → `hsu_nm6154041_00aa720c` (UID 1033) and `kevin0725` →
`hsu_kevin0725_1d547d2f` (UID 1034). Neither currently requires a rename. These are
an inventory snapshot, not authorization to alter their permissions.

## Application routing

Use [the shared-Traefik runbook](../deploy/k8s/SHARED-TRAEFIK.md). Required new
Secret keys are `GATEWAY_CONFIG_SIGNING_KEY` and `GATEWAY_AGENT_TOKEN` in
`hsulab-production/portal-runtime`; the separate agent receives only the token
and `GATEWAY_CONFIG_PUBLIC_KEY`. Configure `APP_ROUTE_SUFFIX=apps.hsulab.net`
and the approved any-subnet policy with `GATEWAY_ALLOW_ANY_UPSTREAM=true`.
Private signing keys never enter the agent or Git.

Deploy the compatible Portal API before the independently pinned agent image.
The shared ingress rollout must preserve existing NAS routing and ACME storage.
Before enabling a real application, obtain its exact hostname, upstream IP/port
and access policy, and separately approve direct/VPN DNS. No Tunnel route is
required. Verify actual TLS, router acceptance, upstream reachability and the
300-second protected-access outage limit; an applied file version is insufficient.

## Failure handling

Turn off NAS reconciliation to stop new automated operations; this does not undo
completed DSM permission or username changes. Inspect ownership and UID before
any recovery. Keep the additive fields and NAS files. Follow the existing
release failure procedure; never automatically restore a production database.

An existing DSM/SMB connection may survive account disablement until DSM closes
it. Do not describe permission removal as instant termination of every session.

## Local verification

On 2026-11-08, the final Portal `bun run check` and production build passed:
114 API tests, 47 Dashboard tests (including the headless-browser refresh
regression), mail/inbound checks and Worker dry runs. Real isolated PostgreSQL
checks passed for account/NAS lifecycle, administrator role conflicts and managed
OIDC/SAML. The lifecycle test includes repeated remote successes followed by
database rollbacks and successful revocation of the same mock NAS UID.

The gateway passed its real API/agent/Traefik 3.6.10 Docker test and all four
renderer checks, including offline rendering with the installed Helm chart.
These do not establish live K3s CSI sharing, NetworkPolicy enforcement, DNS/TLS,
an actual application route or real DSM/SMB acceptance. No production writes or
release were performed. The website branch has its separate verification record
in `docs/DELETION-AUDIT.md`.
