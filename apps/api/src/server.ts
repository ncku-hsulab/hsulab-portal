import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { readConfig } from "./lib/config.ts";
import { GATEWAY_CHANNEL } from "./lib/change-listener.ts";
import { PgBus } from "./lib/realtime/bus.ts";
import { EVENTS_CHANNEL } from "./lib/realtime/events.ts";
import { createDb } from "./lib/db.ts";
import { JOBS_CHANNEL, type JobCoordination } from "./lib/schedule.ts";
import { createMailer } from "./lib/mail.ts";
import { centralSessionBindings, createOidcProvider, createOidcServer } from "./idp/oidc.ts";
import { createAccessTokenResolver } from "./features/cli-access/tokens.ts";
import { createSamlServer } from "./idp/saml.ts";
import { startIconCleanup } from "./features/application-icons/storage.ts";
import { startNasSync } from "./features/nas/sync.ts";
import { startRetention } from "./features/retention/retention.ts";
import { startNotificationDelivery } from "./features/notifications/delivery.ts";
import { startAccessTokenExpiryNotices } from "./features/access-tokens/expiry-notices.ts";
import { startLeaseExpiry } from "./features/app-routes/leases.ts";
import { startReleaseHoldNotices } from "./features/app-routes/release-holds.ts";
import { startGatewayHousekeeping } from "./features/gateway/access-state.ts";
import { startDirectoryUsage } from "./features/app-directory/routes.ts";
import { DIRECTORY_TOPIC, startConnectHousekeeping } from "./features/connect-bridge/directory.ts";
import { rosterAnchor, watchActiveRoster } from "./lib/admin-roster.ts";
import { startPersonalPrefixDns } from "./features/app-routes/personal-prefix-dns.ts";
import { cloudflareDnsProvider } from "./features/app-routes/dns-provider.ts";
import {
  observeBus,
  observeMailer,
  observeOidc,
} from "./features/observability/runtime-metrics.ts";

const config = readConfig();
const db = createDb(config.DATABASE_URL);
const mailer = observeMailer(createMailer(config));
// One provider serves the OIDC port and resolves CLI access tokens for the API in-process.
const oidcProvider = config.OIDC_ISSUER ? createOidcProvider(config, db) : null;
if (oidcProvider) observeOidc(oidcProvider);
// One LISTEN connection per process (each replica its own), so every replica's gateway agents,
// realtime streams and background jobs wake; see docs/REALTIME.md.
const channels = [GATEWAY_CHANNEL, EVENTS_CHANNEL, JOBS_CHANNEL];
const bus = new PgBus(config.DATABASE_URL, channels);
observeBus(bus, channels);
bus.start();
// Shared jobs run on one replica at a time (the bus session holds their locks) and the ones
// with a topic wake on it from any replica.
const coordination: JobCoordination = { locks: bus, changes: bus.changes(JOBS_CHANNEL) };
// The signed administrator roster decides who is an administrator (lib/admin-roster.ts): loaded
// before the first request, then kept current whenever the directory generation moves.
const stopRosterWatch = await watchActiveRoster(db, {
  changes: bus.changes(GATEWAY_CHANNEL),
  anchor: rosterAnchor(config.PUBLIC_ORIGIN),
  topic: DIRECTORY_TOPIC,
});
const app = createApp({
  db,
  config,
  mailer,
  bus,
  ...(oidcProvider && {
    accessTokens: createAccessTokenResolver(
      oidcProvider,
      db,
      config,
      centralSessionBindings(config, db),
    ),
  }),
});
const jobs = [
  startIconCleanup(db, config, coordination),
  startNasSync(db, config, coordination),
  startRetention(db, coordination),
  startNotificationDelivery(db, config, mailer, coordination),
  startAccessTokenExpiryNotices(db, coordination),
  startLeaseExpiry(db, config, coordination),
  startGatewayHousekeeping(db, coordination),
  startReleaseHoldNotices(db, coordination),
  // Per process: it writes what this replica collected in memory.
  startDirectoryUsage(db),
  startConnectHousekeeping(db, config, coordination),
  // Personal address DNS (個人網址); does nothing without CLOUDFLARE_DNS_TOKEN.
  startPersonalPrefixDns(
    db,
    config,
    cloudflareDnsProvider(config.CLOUDFLARE_DNS_TOKEN ?? ""),
    coordination,
  ),
];
const api = serve({ fetch: app.fetch, port: config.PORT, hostname: config.HOST }, (info) => {
  process.stdout.write(`Portal API listening on http://${config.HOST}:${info.port}\n`);
});

// Kubernetes sends SIGTERM before a rollout replaces the pod: stop taking requests and let a
// background pass (a NAS change mid-flight) finish, within the termination grace period.
let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  api.close();
  // Within the 30s grace period; an interrupted NAS pass is resumed after its lease expires.
  const grace = new Promise((resolve) => setTimeout(resolve, 20_000).unref());
  await Promise.race([Promise.allSettled(jobs.map((job) => job?.stop())), grace]);
  stopRosterWatch();
  await bus.stop();
  await db.$disconnect();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
if (oidcProvider) {
  createOidcServer(config, db, oidcProvider).listen(config.OIDC_PORT, config.HOST, () => {
    process.stdout.write(`OIDC provider listening on ${config.HOST}:${config.OIDC_PORT}\n`);
  });
}
if (config.SAML_ISSUER || config.OIDC_ISSUER) {
  createSamlServer({ ...config, SAML_ISSUER: config.SAML_ISSUER ?? config.OIDC_ISSUER }, db).listen(
    config.SAML_PORT,
    config.HOST,
    () => {
      process.stdout.write(`SAML IdP listening on ${config.HOST}:${config.SAML_PORT}\n`);
    },
  );
}
