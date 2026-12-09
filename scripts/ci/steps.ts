// The verify job's steps: the single list `bun run ci` runs, locally and in CI. Edit here, not in
// .github/workflows/ci.yml, which only sets up tools and calls the entry point (AGENTS.md: CI 推送前本機必須先綠).
//
// scripts/ci/run.ts runs the steps in parallel (CI_JOBS at once, longest first: keep the slow ones at the
// top). So no step may depend on another's side effects:
// - `dbs` are the step's own databases. The entry creates each one as a copy of the migrated template, and
//   the step's DATABASE_URL names the first; a step without `dbs` gets a database that does not exist.
//   Two steps never share a database (validateSteps).
// - Servers listen on free ports (apps/api/test/support/free-port.ts), never fixed numbers.
// - TMPDIR is the step's own directory.
// - `needs` names steps that must pass first, to enforce their execution order.
// `{{S3_ENDPOINT}}` and `$CI_DATABASE_BASE` are filled in by the entry point at run time.

export type CiStep = {
  name: string;
  run: string;
  dbs: string[];
  env: Record<string, string>;
  needs?: string[];
  exclusive?: boolean;
};

export const CI_STEPS: CiStep[] = [
  {
    name: "Dashboard: unit and browser tests",
    needs: ["Dashboard: production build"],
    dbs: [],
    env: {},
    run: "bun run --cwd apps/dashboard test\n",
  },
  {
    name: "Check sign-in approval from another device",
    dbs: ["portal_device_approval_test"],
    env: {},
    run: "node apps/api/test/device-approval.integration.ts\n",
  },
  {
    name: "API: types and OpenAPI",
    dbs: [],
    env: {},
    run: "bun run typecheck\n",
  },
  {
    name: "Dashboard: production build",
    dbs: [],
    env: {},
    run: "bun run build\n",
  },
  {
    name: "Dashboard: types",
    dbs: [],
    env: {},
    run: "bun run --cwd apps/dashboard typecheck\n",
  },
  {
    name: "node apps/api/test/app-routes-flow.integration.ts",
    dbs: ["portal_app_routes_flow_test"],
    env: {},
    run: "node apps/api/test/app-routes-flow.integration.ts\n",
  },
  {
    name: "Mail workers: types, format, lint, tests, dry-run deploys",
    dbs: [],
    env: {},
    run: "bun run mail:check\nbun run inbox:check\n",
  },
  {
    name: "API: unit tests",
    dbs: [],
    env: {},
    run: "bun run test\n",
  },
  {
    name: "Check the HsuLab Connect bridge (credentials, stream, notify, leases, machine events, tokens)",
    dbs: ["portal_s2_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_s2_test node apps/api/test/connect-bridge.integration.ts\n",
  },
  {
    name: "Dependency audit",
    dbs: [],
    env: {},
    run: "bun audit\n",
  },
  {
    name: "API: lint",
    dbs: [],
    env: {},
    run: "bun run lint\n",
  },
  {
    name: "Dashboard: lint",
    dbs: [],
    env: {},
    run: "bun run --cwd apps/dashboard lint\n",
  },
  {
    name: "API: format",
    dbs: [],
    env: {},
    run: "bun run format:check\n",
  },
  {
    name: "Dashboard: format",
    dbs: [],
    env: {},
    run: "bun run --cwd apps/dashboard format:check\n",
  },
  {
    name: "bun test deploy/k8s/shared-traefik.test.mjs",
    dbs: [],
    env: {},
    run: "bun test deploy/k8s/shared-traefik.test.mjs\n",
  },
  {
    name: "Check username and NAS lifecycle with real PostgreSQL locks",
    dbs: ["portal_account_lifecycle_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_account_lifecycle_test node apps/api/test/nas-lifecycle.integration.ts\n",
  },
  {
    name: "Check member deletion and the NAS account deletion job (mock DSM)",
    dbs: ["portal_member_deletion_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_member_deletion_test node apps/api/test/member-deletion.integration.ts\n",
  },
  {
    name: "Check the 需要 NAS 帳號 app setting and the app list it decides",
    dbs: ["portal_nas_app_test"],
    env: {},
    run: "node apps/api/test/nas-app.integration.ts\n",
  },
  {
    name: "Check the Connect revocations with real PostgreSQL",
    dbs: ["portal_connect_bridge_test"],
    env: {},
    run: "node apps/api/test/connect-revocations.integration.ts\n",
  },
  {
    name: "Check Connect chain roots with real PostgreSQL",
    dbs: ["portal_chain_roots_test"],
    env: {},
    run: "node apps/api/test/chain-roots.integration.ts\n",
  },
  {
    name: "Check the Connect truncate guards with real PostgreSQL",
    dbs: ["portal_truncate_guards_test"],
    env: {},
    run: "node apps/api/test/truncate-guards.integration.ts\n",
  },
  {
    name: "Check that gateway triggers wake every replica's listener",
    dbs: ["portal_gateway_notify_test"],
    env: {},
    run: "node apps/api/test/gateway-notify.integration.ts\n",
  },
  {
    name: "Check that cached access-state parts build the same bytes as a full read",
    dbs: ["portal_gateway_access_cache_test"],
    env: {},
    run: "node apps/api/test/gateway-access-cache.integration.ts\n",
  },
  {
    name: "Check realtime events across two API replicas",
    dbs: ["portal_realtime_test"],
    env: {},
    run: "node apps/api/test/realtime.integration.ts\n",
  },
  {
    name: "Check that background jobs wake on notifications and run on one replica at a time",
    dbs: ["portal_jobs_notify_test"],
    env: {},
    run: "node apps/api/test/jobs-notify.integration.ts\n",
  },
  {
    name: "Check that 登出 ends every sign-in and pushes skip the device that started them",
    dbs: ["portal_sign_out_test"],
    env: {},
    run: "node apps/api/test/sign-out.integration.ts\n",
  },
  {
    name: "Check token 輪替: 24-hour overlap, 立即撤銷舊密鑰, owner-only and rate-limited",
    dbs: ["portal_token_rotation_test"],
    env: {},
    run: "node apps/api/test/token-rotation.integration.ts\n",
  },
  {
    name: "Check per-device 接收登入請求: own sessions only, on needs a recent check",
    dbs: ["portal_sign_in_request_devices_test"],
    env: {},
    run: "node apps/api/test/sign-in-request-devices.integration.ts\n",
  },
  {
    name: "bun deploy/k8s/check-receive.mjs",
    dbs: [],
    env: {},
    run: "bun deploy/k8s/check-receive.mjs\n",
  },
  {
    name: "node deploy/k8s/check-delivery.mjs",
    dbs: [],
    env: {},
    run: "node deploy/k8s/check-delivery.mjs\n",
  },
  {
    name: "node deploy/k8s/check-tunnel-route.mjs",
    dbs: [],
    env: {},
    run: "node deploy/k8s/check-tunnel-route.mjs\n",
  },
  {
    name: "node deploy/k8s/check-ingress.mjs",
    dbs: [],
    env: {},
    run: "node deploy/k8s/check-ingress.mjs\n",
  },
  {
    name: "Check that every production image is pinned by digest",
    dbs: [],
    env: {},
    run: "node deploy/check-image-pins.mjs\n",
  },
  {
    name: "node deploy/k8s/check-connect.mjs",
    dbs: [],
    env: {},
    run: "node deploy/k8s/check-connect.mjs\n",
  },
  {
    name: "node deploy/k8s/check-backup-connect.mjs",
    dbs: [],
    env: {},
    run: "node deploy/k8s/check-backup-connect.mjs\n",
  },
  {
    name: "Check email login transactions and failed-send quotas",
    dbs: ["portal_email_flow_test"],
    env: {},
    run: "node apps/api/test/email-flow.integration.ts\n",
  },
  {
    name: "node apps/api/test/oidc-flow.integration.ts",
    dbs: ["portal_oidc_flow_test"],
    env: {},
    run: "node apps/api/test/oidc-flow.integration.ts\n",
  },
  {
    name: "node apps/api/test/oidc-adapter.integration.ts",
    dbs: ["portal_oidc_adapter_test"],
    env: {},
    run: "node apps/api/test/oidc-adapter.integration.ts\n",
  },
  {
    name: "Check history retention",
    dbs: ["portal_retention_test"],
    env: {},
    run: "node apps/api/test/retention.integration.ts\n",
  },
  {
    name: "Check the release preflight for outdated gateway agents",
    dbs: ["portal_release_gate_test"],
    env: {},
    run: "node apps/api/test/release-gate.integration.ts\n",
  },
  {
    name: "Check the shared rate limiter across two replicas",
    dbs: ["portal_rate_limit_test"],
    env: {},
    run: "node apps/api/test/rate-limit.integration.ts\n",
  },
  {
    name: "Check personal API tokens, scopes and the API guard",
    dbs: ["portal_api_tokens_test"],
    env: {},
    run: "node apps/api/test/api-tokens.integration.ts\n",
  },
  {
    name: "Check sign-in protection",
    dbs: ["portal_sign_in_protection_test"],
    env: {},
    run: "node apps/api/test/sign-in-protection.integration.ts\n",
  },
  {
    name: "Check gateway triggers cover every column the access state reads",
    dbs: ["portal_gateway_triggers_test"],
    env: {},
    run: "node apps/api/test/gateway-triggers.integration.ts\n",
  },
  {
    name: "Check the member rule in the database and the sign-in audience constraint",
    dbs: ["portal_member_access_test"],
    env: {},
    run: "node apps/api/test/member-access.integration.ts\n",
  },
  {
    name: "Check the notification outbox, delivery, action tokens and inbox API",
    dbs: ["portal_notifications_test"],
    env: {},
    run: "node apps/api/test/notifications.integration.ts\n",
  },
  {
    name: "Check the Alertmanager webhook: critical-only notices to IT staff, resolve in place, 需要處理",
    dbs: ["portal_alerts_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_alerts_test node apps/api/test/alerts.integration.ts\n",
  },
  {
    name: "Check announcements (audience, visibility, email opt-in and 一定寄出, rate limit, deletion)",
    dbs: ["portal_announcements_test"],
    env: {},
    run: "node apps/api/test/announcements.integration.ts\n",
  },
  {
    name: "Check D6 connect_key (empty chain at CLI sign-in)",
    dbs: ["portal_cli_connect_key_test"],
    env: {},
    run: "node apps/api/test/cli-connect-key.integration.ts\n",
  },
  {
    name: "Check automation test accounts (key sign-in, grouped notices, revocation)",
    dbs: ["portal_automation_test"],
    env: {},
    run: "node apps/api/test/automation-flow.integration.ts\n",
  },
  {
    name: "Check the sign-in page's destination lookup",
    dbs: ["portal_destination_test"],
    env: {},
    run: "node apps/api/test/sign-in-destination.integration.ts\n",
  },
  {
    name: "Check new-mail notifications for mailbox readers",
    dbs: ["portal_mailpush_test"],
    env: {},
    run: "node apps/api/test/mailbox-notify.integration.ts\n",
  },
  {
    name: "Check the Passkey-encrypted NAS password vault",
    dbs: ["portal_nas_vault_test"],
    env: {},
    run: "node apps/api/test/nas-vault.integration.ts\n",
  },
  {
    name: "Check managed application SSO credentials and protocol interoperability",
    dbs: ["portal_sso_test"],
    env: {},
    run: "node apps/api/test/application-sso.integration.ts\n",
  },
  {
    name: "Check private preferences and independent directory/access roles",
    dbs: ["portal_directory_preferences_test"],
    env: {},
    run: "node apps/api/test/directory-preferences.integration.ts\n",
  },
  {
    name: "Check per-role application links and their owners",
    dbs: ["portal_application_links_test"],
    env: {},
    run: "node apps/api/test/application-links.integration.ts\n",
  },
  {
    name: "Check handing an app to another owner",
    dbs: ["portal_app_owner_test"],
    env: {},
    run: "node apps/api/test/app-owner.integration.ts\n",
  },
  {
    name: "Check placing an app in its directory section",
    dbs: ["portal_app_position_test"],
    env: {},
    run: "node apps/api/test/app-position.integration.ts\n",
  },
  {
    name: "Check the shared app category list and its member scope",
    dbs: ["portal_app_categories_test"],
    env: {},
    run: "node apps/api/test/app-categories.integration.ts\n",
  },
  {
    name: "Check the first-sign-in guide's per-user progress",
    dbs: ["portal_onboarding_test"],
    env: {},
    run: "node apps/api/test/onboarding-flow.integration.ts\n",
  },
  {
    name: "Check durable provider jobs",
    dbs: ["portal_inventory_test"],
    env: {},
    run: "node apps/api/test/inventory-flow.integration.ts\n",
  },
  {
    name: "Check outbound GitHub grants",
    dbs: ["portal_github_membership_test"],
    env: {},
    run: "node apps/api/test/github-membership.integration.ts\n",
  },
  {
    name: "Check GitHub directory users",
    dbs: ["portal_github_people_test"],
    env: {},
    run: "node apps/api/test/github-people.integration.ts\n",
  },
  {
    name: "Check application icons against private container S3",
    dbs: ["portal_application_icons_test"],
    env: {
      S3_ENDPOINT: "{{S3_ENDPOINT}}",
      S3_ACCESS_KEY_ID: "ci-icon-access-key",
      S3_SECRET_ACCESS_KEY: "ci-icon-secret-key-only-not-production",
    },
    run: "node apps/api/test/application-icons.integration.ts\n",
  },
  {
    name: "Check mailbox permissions, MIME and recoverable deletion against private S3",
    dbs: ["portal_mailbox_flow_test"],
    env: {
      S3_ENDPOINT: "{{S3_ENDPOINT}}",
      S3_ACCESS_KEY_ID: "ci-icon-access-key",
      S3_SECRET_ACCESS_KEY: "ci-icon-secret-key-only-not-production",
    },
    run: "node apps/api/test/mailbox-flow.integration.ts\n",
  },
  {
    name: "node apps/api/test/operator-admin.integration.ts",
    dbs: ["portal_operator_admin_test"],
    env: {},
    run: "node apps/api/test/operator-admin.integration.ts\n",
  },
  {
    name: "node apps/api/test/passkey-flow.integration.ts",
    dbs: ["portal_passkey_flow_test"],
    env: {},
    run: "node apps/api/test/passkey-flow.integration.ts\n",
  },
  {
    name: "node apps/api/test/reauth-flow.integration.ts",
    dbs: ["portal_reauth_flow_test"],
    env: {},
    run: "node apps/api/test/reauth-flow.integration.ts\n",
  },
  {
    name: "Check OAuth sign-in, linking as a factor change and strong-session re-verification",
    dbs: ["portal_oauth_flow_test"],
    env: {},
    run: "node apps/api/test/oauth-flow.integration.ts\n",
  },
  {
    name: "Check the admin console: filters, paging and the strong-session gate",
    dbs: ["portal_admin_console_test"],
    env: {},
    run: "node apps/api/test/admin-console.integration.ts\n",
  },
  {
    name: "Check creating administrators and members",
    dbs: ["portal_admin_create_test"],
    env: {},
    run: "node apps/api/test/admin-create.integration.ts\n",
  },
  {
    name: "Check deleting applications and what goes with them",
    dbs: ["portal_app_deletion_test"],
    env: {},
    run: "APP_DELETION_TEST_DATABASE=portal_app_deletion_test node apps/api/test/app-deletion.integration.ts\n",
  },
  {
    name: "Check the application owner migration",
    dbs: ["portal_owner_migration_source_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_owner_migration_source_test node apps/api/test/app-owner-migration.integration.ts\n",
  },
  {
    name: "Check route leases",
    dbs: ["portal_leases_test"],
    env: {},
    run: "node apps/api/test/app-route-leases.integration.ts\n",
  },
  {
    name: "Check the audit log",
    dbs: ["portal_audit_flow_test"],
    env: {},
    run: "node apps/api/test/audit-flow.integration.ts\n",
  },
  {
    name: "Check CLI sign-in",
    dbs: ["portal_cli_auth_test"],
    env: {},
    run: "node apps/api/test/cli-auth.integration.ts\n",
  },
  {
    name: "Check CLI sessions",
    dbs: ["portal_cli_sessions_test"],
    env: {},
    run: "node apps/api/test/cli-sessions.integration.ts\n",
  },
  {
    name: "Check email changes",
    dbs: ["portal_email_change_test"],
    env: {},
    run: "node apps/api/test/email-change.integration.ts\n",
  },
  {
    name: "Check the last-administrator guard",
    dbs: ["portal_last_admin_test"],
    env: {},
    run: "node apps/api/test/last-admin.integration.ts\n",
  },
  {
    name: "Check personal prefix DNS",
    dbs: ["portal_personal_prefix_dns_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_personal_prefix_dns_test node apps/api/test/personal-prefix-dns.integration.ts\n",
  },
  {
    name: "Check the personal prefix backfill migration",
    dbs: ["portal_pp_migration_source_test"],
    env: {},
    run: "node apps/api/test/personal-prefix-migration.integration.ts\n",
  },
  {
    name: "Check personal prefixes",
    dbs: ["portal_personal_prefix_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_personal_prefix_test node apps/api/test/personal-prefix.integration.ts\n",
  },
  {
    name: "Check sessions and sign-out",
    dbs: ["portal_session_flow_test"],
    env: {},
    run: "node apps/api/test/session-flow.integration.ts\n",
  },
  {
    name: "Check browser session keys",
    dbs: ["portal_signing_p2_test"],
    env: {},
    run: "node apps/api/test/session-key.integration.ts\n",
  },
  {
    name: "Check tab bar preferences",
    dbs: ["portal_tab_bar_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_tab_bar_test node apps/api/test/tab-bar.integration.ts\n",
  },
  {
    name: "Check the user list",
    dbs: ["portal_user_list_test"],
    env: {},
    run: "node apps/api/test/user-list.integration.ts\n",
  },
  {
    name: "node apps/api/test/gateway-probe.integration.ts",
    dbs: ["portal_gateway_probe_test"],
    env: {},
    run: "node apps/api/test/gateway-probe.integration.ts\n",
  },
  {
    name: "Check external people sign-in, guest lists and requests on isolated data",
    dbs: ["portal_guests_test"],
    env: {},
    run: "node apps/api/test/gateway-guests.integration.ts\n",
  },
  {
    name: "Check a route and its sign-in app as one entry, and the migration's data step",
    dbs: ["portal_route_sso_test"],
    env: {},
    run: "DATABASE_URL=$CI_DATABASE_BASE/portal_route_sso_test node apps/api/test/route-sso-link.integration.ts\n",
  },
  {
    name: "node apps/api/test/mailbox-admin-flow.integration.ts",
    dbs: ["portal_mailbox_admin_test"],
    env: {},
    run: "node apps/api/test/mailbox-admin-flow.integration.ts\n",
  },
  {
    name: "node apps/api/test/sign-in-removal.integration.ts",
    dbs: ["portal_sign_in_removal_test"],
    env: {},
    run: "node apps/api/test/sign-in-removal.integration.ts\n",
  },
  {
    name: "node apps/api/test/mfa-flow.integration.ts",
    dbs: ["portal_mfa_flow_test"],
    env: {},
    run: "node apps/api/test/mfa-flow.integration.ts\n",
  },
  {
    name: "Check restricted MFA recovery and fresh sign-in",
    dbs: ["portal_mfa_reset_test"],
    env: {},
    run: "node apps/api/test/mfa-reset.security.mjs\n",
  },
  {
    name: "Check setting up a new factor from a recovery sign-in or an MFA reset",
    dbs: ["portal_recovery_setup_test"],
    env: {},
    run: "node apps/api/test/recovery-setup.integration.ts\n",
  },
  {
    name: "node apps/api/test/saml-flow.integration.ts",
    dbs: ["portal_saml_flow_test"],
    env: {},
    run: "node apps/api/test/saml-flow.integration.ts\n",
  },
  {
    name: "Check the gateway agent with shared Traefik 3.6.10 and isolated data",
    // Its save-to-effect latency budget is measured across Docker and the gateway.
    exclusive: true,
    dbs: ["portal_gateway_test"],
    env: { GATEWAY_E2E_TRAEFIK_IMAGE: "traefik:v3.6.10" },
    run: "node apps/api/test/apps-gateway.e2e.ts\n",
  },
  {
    name: "Check route change history",
    // Its two 50-request bursts exercise connection-pool contention by themselves.
    exclusive: true,
    dbs: ["portal_route_changes_test"],
    env: {},
    run: "node apps/api/test/route-changes.integration.ts\n",
  },
];

/** Unique names, known `needs`, and one owner per database: the conditions for running steps in parallel. */
export function validateSteps(steps: CiStep[]) {
  const names = new Set<string>();
  const databases = new Map<string, string>();
  for (const step of steps) {
    if (names.has(step.name)) throw new Error(`two steps are named "${step.name}"`);
    names.add(step.name);
    for (const db of step.dbs) {
      if (!/^portal_[a-z0-9_]+_test$/.test(db)) throw new Error(`database name ${db}`);
      const owner = databases.get(db);
      if (owner)
        throw new Error(`"${owner}" and "${step.name}" share ${db}: each step needs its own`);
      databases.set(db, step.name);
    }
  }
  const ready = new Set<string>();
  while (ready.size < steps.length) {
    const previous = ready.size;
    for (const step of steps) {
      for (const need of step.needs ?? [])
        if (!names.has(need)) throw new Error(`"${step.name}" needs unknown step "${need}"`);
      if ((step.needs ?? []).every((need) => ready.has(need))) ready.add(step.name);
    }
    if (previous === ready.size) throw new Error("Circular dependencies in the CI steps");
  }
}
