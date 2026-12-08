import { createHash } from "node:crypto";
import type { Db } from "../../lib/db.ts";
import { currentGeneration } from "../gateway/access-state.ts";
import {
  canonicalJson,
  cidrContains,
  parseCidr,
  parseGatewayConfig,
  serviceName,
  type Cidr,
  type GatewayConfig,
} from "./gateway-config.ts";
import { upstreamAddresses } from "./cluster-dns.ts";
import { machineConfirmations, machineWait, type MachineWait } from "./machine-target.ts";
import { agentCurrent } from "./agent-release.ts";
import { AGENT_ONLINE_MS } from "./probe.ts";

/**
 * Where the gateways stand for one viewer: the newest configuration and access generation,
 * what every agent acked on its stream, and which of the viewer's routes are not served. A
 * saved change is in effect once every online agent holds its receipt's version and generation.
 */

export type GatewaySync = {
  cursor: string;
  configVersion: number | null;
  configAt: string | null;
  generation: number;
  agents: {
    agentId: string;
    online: boolean;
    appliedVersion: number | null;
    accessGeneration: number | null;
    lastSeenAt: string;
    lastError: string | null;
    routeErrors: { routeId: string; code: string }[];
    agentVersion: string | null;
    /** It cannot read the access-state format this Portal sends. */
    outdated: boolean;
  }[];
  notServed: { routeId: string; code: string }[];
  /**
   * Served, but with a known gap: an INTERNAL member route whose prefix has no DNS records yet
   * (`member_dns_pending`); it gets a per-host certificate by DNS-01 until they exist.
   */
  warnings: { routeId: string; code: string }[];
};

/** INTERNAL member routes whose prefix is not READY in DNS (個人網址) among the visible routes. */
async function memberDnsWarnings(db: Db, visibleRouteIds: readonly string[]) {
  if (!visibleRouteIds.length) return [];
  const routes = await db.appRoute.findMany({
    where: { id: { in: [...visibleRouteIds] }, zone: "MEMBER", ingress: "INTERNAL" },
    select: { id: true, namespace: true },
  });
  if (!routes.length) return [];
  const ready = new Set(
    (
      await db.personalPrefix.findMany({
        where: {
          prefix: { in: [...new Set(routes.map((route) => route.namespace))] },
          dnsState: "READY",
        },
        select: { prefix: true },
      })
    ).map((row) => row.prefix),
  );
  return routes
    .filter((route) => !ready.has(route.namespace))
    .map((route) => ({ routeId: route.id, code: "member_dns_pending" }));
}

/** How long one `GET …/sync?since=` waits for a change. */
export const SYNC_WAIT_MS = 20_000;
const SYNC_POLL_MS = 250;

const ROUTE_ERROR = /^[a-z_]{1,40}$/;

function routeErrorsOf(raw: unknown, visible: ReadonlySet<string>) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item: unknown) => {
    if (!item || typeof item !== "object") return [];
    const { routeId, code } = item as { routeId?: unknown; code?: unknown };
    return typeof routeId === "string" &&
      visible.has(routeId) &&
      typeof code === "string" &&
      ROUTE_ERROR.test(code)
      ? [{ routeId, code }]
      : [];
  });
}

/** A route that exists but is not in the newest configuration was left out by the compiler. */
const NOT_IN_CONFIG = "invalid_config";
/**
 * Waiting for its machine (D12): `service_not_public` until the machine's signed policy allows
 * public routes for the service, `machine_owner_required` when Connect named another owner.
 */
/** Left out because no approved network covers its address (say, the network was removed). */
const OUTSIDE_NETWORKS = "network_not_approved";
/** Left out because its Service name does not resolve (yet). */
const NO_SERVICE = "service_not_found";
/** An INFRA route while APP_ROUTE_INFRA_SUFFIX is unset: it has no name, so it is not served. */
const INFRA_SUFFIX_UNSET = "infra_suffix_unset";

/**
 * Routes missing from the newest configuration, with why: D12 for machine routes, the approved
 * networks (as that configuration lists them) for IP routes.
 */
async function notServed(
  db: Db,
  visibleRouteIds: readonly string[],
  latest: Pick<GatewayConfig, "routes" | "networks" | "allowAnyUpstream" | "infraSuffix">,
) {
  const served = new Set(latest.routes.map((route) => route.id));
  const missing = visibleRouteIds.filter((id) => !served.has(id));
  if (!missing.length) return [];
  const [machines, addresses, infra] = await Promise.all([
    db.appRoute.findMany({
      where: { id: { in: missing }, machineId: { not: null } },
      select: { id: true, machineId: true, machineService: true, machineClaimedBy: true },
    }),
    db.appRoute.findMany({
      where: { id: { in: missing }, upstreamHost: { not: null } },
      select: { id: true, upstreamHost: true },
    }),
    db.appRoute.findMany({
      where: { id: { in: missing }, zone: "INFRA" },
      select: { id: true },
    }),
  ]);
  const infraIds = new Set(infra.map((route) => route.id));
  const approved = latest.networks
    .map(parseCidr)
    .filter((network): network is Cidr => network !== null);
  const reaches = await upstreamAddresses(addresses.map((route) => route.upstreamHost));
  const unresolved = new Set(
    addresses
      .filter((route) => serviceName(route.upstreamHost!) && !reaches(route.upstreamHost).length)
      .map((route) => route.id),
  );
  const outside = new Set(
    latest.allowAnyUpstream
      ? []
      : addresses
          .filter((route) =>
            reaches(route.upstreamHost).some(
              (address) => !approved.some((network) => cidrContains(network, address)),
            ),
          )
          .map((route) => route.id),
  );
  const confirmed = await machineConfirmations(
    db,
    machines.flatMap((route) => (route.machineId ? [route.machineId] : [])),
  );
  const waiting = new Map<string, MachineWait>();
  for (const route of machines) {
    const wait = machineWait(route, confirmed);
    if (wait) waiting.set(route.id, wait);
  }
  return missing.map((routeId) => ({
    routeId,
    code:
      (infraIds.has(routeId) && !latest.infraSuffix ? INFRA_SUFFIX_UNSET : null) ??
      waiting.get(routeId) ??
      (unresolved.has(routeId)
        ? NO_SERVICE
        : outside.has(routeId)
          ? OUTSIDE_NETWORKS
          : NOT_IN_CONFIG),
  }));
}

export async function gatewaySync(
  db: Db,
  visibleRouteIds: readonly string[],
  now = Date.now(),
): Promise<GatewaySync> {
  const visible = new Set(visibleRouteIds);
  const [latest, generation, reports, warnings] = await Promise.all([
    db.gatewayConfigVersion.findFirst({
      orderBy: { version: "desc" },
      select: { version: true, body: true, createdAt: true },
    }),
    currentGeneration(db),
    db.gatewayAgentReport.findMany({ orderBy: { agentId: "asc" } }),
    memberDnsWarnings(db, visibleRouteIds),
  ]);
  let served: GatewayConfig | null = null;
  if (latest)
    try {
      served = parseGatewayConfig(JSON.parse(latest.body));
    } catch {
      served = null;
    }
  const content = {
    configVersion: latest?.version ?? null,
    configAt: latest?.createdAt.toISOString() ?? null,
    generation,
    agents: reports.map((report) => ({
      agentId: report.agentId,
      online: now - report.lastSeenAt.getTime() < AGENT_ONLINE_MS,
      appliedVersion: report.appliedVersion,
      accessGeneration: report.accessGeneration === null ? null : Number(report.accessGeneration),
      lastSeenAt: report.lastSeenAt.toISOString(),
      lastError: report.lastError,
      routeErrors: routeErrorsOf(report.routeErrors, visible),
      agentVersion: report.agentVersion,
      outdated: !agentCurrent(report),
    })),
    notServed: served ? await notServed(db, visibleRouteIds, served) : [],
    warnings,
  };
  // lastSeenAt moves with every ack; only what a status page shows decides the cursor.
  const cursor = createHash("sha256")
    .update(
      canonicalJson({
        ...content,
        agents: content.agents.map(({ lastSeenAt: _lastSeenAt, ...agent }) => agent),
      }),
    )
    .digest("base64url")
    .slice(0, 22);
  return { cursor, ...content };
}

/**
 * The long poll: answers as soon as the status differs from `since`, or null after `waitMs`.
 * It reads a few small rows every 250 ms while someone waits; nothing is written.
 */
export async function waitForSync(
  db: Db,
  visibleRouteIds: readonly string[],
  since: string | null,
  signal: AbortSignal,
  waitMs = SYNC_WAIT_MS,
): Promise<GatewaySync | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const sync = await gatewaySync(db, visibleRouteIds);
    if (sync.cursor !== since) return sync;
    if (signal.aborted || Date.now() >= deadline) return null;
    await new Promise((resolve) => setTimeout(resolve, SYNC_POLL_MS));
  }
}
