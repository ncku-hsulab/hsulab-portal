import { serviceResolver } from "../features/app-routes/cluster-dns.ts";
import {
  parseOverrides,
  planClusterDnsMigration,
} from "../features/app-routes/cluster-dns-migration.ts";
import { parseCidr, parseCidrList, type Cidr } from "../features/app-routes/gateway-config.ts";
import { createRouteChanges } from "../features/app-routes/route-changes.ts";
import { readConfig } from "../lib/config.ts";
import { createDb } from "../lib/db.ts";

// Moves address routes that target a ClusterIP to the Service's DNS name. Run it inside the
// cluster (the Portal pod), with the API's environment:
//   node apps/api/src/scripts/migrate-cluster-dns.ts                 # dry run: prints the plan
//   node apps/api/src/scripts/migrate-cluster-dns.ts --apply         # saves each change
//   … --map 10.43.26.155=aldine.aldine.svc                           # when no reverse record
// Each change is saved like any edit (revision, audit, gateway publish), as SYSTEM, so it shows
// in the route's history and can be undone there.
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const maps = args.flatMap((arg, index) => (arg === "--map" ? [args[index + 1] ?? ""] : []));
const unknown = args.filter(
  (arg, index) => arg !== "--apply" && arg !== "--map" && args[index - 1] !== "--map",
);
if (unknown.length) throw new Error(`Unknown arguments: ${unknown.join(" ")}`);

const config = readConfig();
const db = createDb(config.DATABASE_URL);
try {
  const [routes, networks] = await Promise.all([
    db.appRoute.findMany({
      where: { upstreamHost: { not: null } },
      orderBy: { hostnameLabel: "asc" },
      select: {
        id: true,
        hostnameLabel: true,
        zone: true,
        namespace: true,
        revision: true,
        upstreamHost: true,
        upstreamPort: true,
        upstreamScheme: true,
        upstreamInsecure: true,
      },
    }),
    db.upstreamNetwork.findMany({ select: { cidr: true } }),
  ]);
  const steps = await planClusterDnsMigration(
    routes.map((route) => ({
      id: route.id,
      hostnameLabel: route.hostnameLabel,
      revision: route.revision,
      upstreamHost: route.upstreamHost!,
      upstreamPort: route.upstreamPort ?? 0,
    })),
    {
      resolver: serviceResolver,
      overrides: parseOverrides(maps),
      approved: networks
        .map((network) => parseCidr(network.cidr))
        .filter((network): network is Cidr => network !== null),
      blocked: parseCidrList(config.GATEWAY_BLOCKED_CIDRS),
      allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
    },
  );
  if (!steps.length) process.stdout.write("No route targets a ClusterIP; nothing to do.\n");
  const changes = createRouteChanges(db, config);
  let failed = 0;
  for (const step of steps) {
    const where = `${step.route.hostnameLabel}: ${step.from}:${step.route.upstreamPort}`;
    if ("skipped" in step) {
      failed += 1;
      process.stdout.write(`skip  ${where} (${step.skipped})\n`);
      continue;
    }
    const line = `${where} → ${step.to}:${step.route.upstreamPort} (${step.via})`;
    if (!apply) {
      process.stdout.write(`plan  ${line}\n`);
      continue;
    }
    const stored = routes.find((route) => route.id === step.route.id)!;
    const result = await changes.patch(
      { id: null, source: "SYSTEM" },
      step.route.id,
      step.route.revision,
      {
        upstream: {
          scheme: stored.upstreamScheme === "https" ? "https" : "http",
          host: step.to,
          port: step.route.upstreamPort,
          insecure: stored.upstreamInsecure,
        },
      },
    );
    if (result.ok)
      process.stdout.write(
        `done  ${line}, revision ${result.receipt.revision}, configuration v${result.receipt.configVersion ?? "-"}\n`,
      );
    else {
      failed += 1;
      process.stdout.write(
        `fail  ${line}: ${"problem" in result ? result.problem : result.kind}\n`,
      );
    }
  }
  if (!apply && steps.some((step) => "to" in step))
    process.stdout.write("Dry run: nothing saved. Run again with --apply to save these.\n");
  if (failed) process.exitCode = 1;
} finally {
  await db.$disconnect();
}
