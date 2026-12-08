import type { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import type { MachineRouteMode } from "../../generated/prisma/enums.ts";
import {
  candidateProblem,
  canonicalJson,
  configIssues,
  parseCidr,
  gatewayConfigSchema,
  parseCidrList,
  parseGatewayConfig,
  serviceNames,
  signConfig,
  type Cidr,
  type ServiceResolutions,
  type GatewayConfig,
  type GatewayRoute,
  type GatewayUpstream,
  type MachineMode,
  type Requirement,
} from "./gateway-config.ts";
import { machineConfirmations, machineWait, type MachineConfirmations } from "./machine-target.ts";
import { serviceResolver, type ServiceResolver } from "./cluster-dns.ts";
import { routeAddress, routeSuffixes, type RouteSuffixes } from "./suffixes.ts";
import { memberWildcardNames } from "./personal-prefix.ts";

/**
 * The gateway configuration follows the database: a change commits its rows (and a
 * GatewayConfigChange), then one compiler signs the whole desired configuration for every change
 * committed so far, as a new version when anything differs (config-changes.ts). There is no
 * draft state and no separate publish step.
 */

type Client = Db | Prisma.TransactionClient;
type Desired = Omit<GatewayConfig, "format" | "version" | "issuedAt">;

const RULE_REQUIREMENTS = {
  PUBLIC: "PUBLIC",
  SSO: "SIGN_IN",
  SSO_OR_TOKEN: "SIGN_IN_OR_TOKEN",
  TOKEN: "TOKEN",
} as const satisfies Record<"PUBLIC" | "SSO" | "SSO_OR_TOKEN" | "TOKEN", Requirement>;

const MACHINE_MODES = {
  AUTO: "auto",
  DIRECT: "direct",
  TUNNEL: "tunnel",
} as const satisfies Record<MachineRouteMode, MachineMode>;

type TargetColumns = {
  id: string;
  upstreamScheme: string | null;
  upstreamHost: string | null;
  upstreamPort: number | null;
  upstreamInsecure: boolean;
  machineId: string | null;
  machineService: string | null;
  machineMode: MachineRouteMode | null;
  machineDirectCandidate: string | null;
};

/** A stored route's target as signed: its address, or its machine service. */
export function routeUpstream(route: TargetColumns): GatewayUpstream {
  if (route.machineId && route.machineService && route.machineMode)
    return {
      kind: "machine",
      machineId: route.machineId,
      service: route.machineService,
      mode: MACHINE_MODES[route.machineMode],
      ...(route.machineDirectCandidate ? { directCandidate: route.machineDirectCandidate } : {}),
    };
  if (route.upstreamScheme && route.upstreamHost && route.upstreamPort)
    return {
      kind: "address",
      scheme: route.upstreamScheme as "http" | "https",
      host: route.upstreamHost,
      port: route.upstreamPort,
      insecure: route.upstreamInsecure,
    };
  // The database check (AppRoute_target_check) keeps exactly one target.
  throw new Error(`Route ${route.id} has no target`);
}

/**
 * A stored route's policy as signed: its own requirement, who may sign in and its path rules.
 * Member roles travel in the access state, not here.
 */
export function signedPolicy(route: {
  accessMode: "PUBLIC" | "SIGN_IN";
  membersEnabled: boolean;
  externalsEnabled: boolean;
  rules: {
    id: string;
    prefix: string;
    methods: string[];
    mode: keyof typeof RULE_REQUIREMENTS;
    audience: "ANY" | "MEMBERS" | "EXTERNALS";
  }[];
}): Pick<GatewayRoute, "access" | "rules"> {
  return {
    access: {
      mode: route.accessMode,
      members: route.membersEnabled,
      externals: route.externalsEnabled,
    },
    rules: route.rules.map((rule) => ({
      id: rule.id,
      prefix: rule.prefix,
      methods: [...rule.methods].sort() as GatewayRoute["rules"][number]["methods"],
      requirement: RULE_REQUIREMENTS[rule.mode],
      audience: rule.audience,
    })),
  };
}

/** Whether a stored route may be signed: any IP route, a machine route its machine confirmed. */
export function servable(
  route: {
    machineId: string | null;
    machineService: string | null;
    machineClaimedBy: string | null;
  },
  confirmed: MachineConfirmations,
): boolean {
  return machineWait(route, confirmed) === null;
}

/**
 * What the gateway should serve right now, without version or time. `only` limits it to some
 * routes (to check a change before it commits).
 */
export async function desiredConfig(
  db: Client,
  suffixes: RouteSuffixes,
  allowAnyUpstream = false,
  only?: readonly string[],
): Promise<Desired> {
  const [networks, stored, readyPrefixes] = await Promise.all([
    db.upstreamNetwork.findMany({ orderBy: { cidr: "asc" }, select: { cidr: true } }),
    db.appRoute.findMany({
      ...(only ? { where: { id: { in: [...only] } } } : {}),
      orderBy: { hostnameLabel: "asc" },
      include: { rules: { orderBy: { position: "asc" } } },
    }),
    // Personal prefixes whose wildcard DNS records exist (個人網址, personal-prefix-dns.ts).
    db.personalPrefix.findMany({ where: { dnsState: "READY" }, select: { prefix: true } }),
  ]);
  const memberWildcards = memberWildcardNames(
    readyPrefixes.map((row) => row.prefix),
    suffixes,
  );
  // D12: a machine route is served only while its service's current policy allows public
  // routes (and, when it was attached before Portal knew the machine, its owner is the member
  // who attached it). Others wait (kept in the database; the route and the sync status say
  // why) and come in on their own with the compile that follows Connect's next set.
  const confirmed = await machineConfirmations(
    db,
    stored.flatMap((route) => (route.machineId ? [route.machineId] : [])),
  );
  // A route without an address (an INFRA route while APP_ROUTE_INFRA_SUFFIX is unset) is kept in
  // the database and reported as not served (sync.ts), never served under another suffix.
  const routes = stored.flatMap((route) => {
    const host = routeAddress(suffixes, route);
    return host !== null && servable(route, confirmed) ? [{ route, host }] : [];
  });
  const inUse = [
    ...new Set(routes.flatMap(({ route }) => (route.customHost ? [route.customHost] : []))),
  ].sort();
  return {
    suffix: suffixes.wan,
    // Sent only when it differs, so agents without the field keep accepting the config.
    ...(suffixes.internal !== suffixes.wan ? { internalSuffix: suffixes.internal } : {}),
    // INFRA routes (2026-12-08), only when the zone is set up (agents before it reject it).
    ...(suffixes.infra ? { infraSuffix: suffixes.infra } : {}),
    // The custom domains routes use, only when there are any (agents before the field reject
    // it). The agent serves a host outside the suffixes only when it is on this list.
    ...(inUse.length ? { customHosts: inUse } : {}),
    // Only when there are some (agents without the field reject it; see gateway-config.ts).
    ...(memberWildcards.length ? { memberWildcards } : {}),
    allowAnyUpstream,
    networks: networks.map((network) => network.cidr),
    routes: routes.map(({ route, host }): GatewayRoute => ({
      id: route.id,
      host,
      enabled: route.enabled,
      ingress: route.ingress,
      upstream: routeUpstream(route),
      ...signedPolicy(route),
      sourceAllowlist: route.sourceAllowlist,
      tokenHeader: route.tokenHeader,
    })),
  };
}

/** The served content of a signed configuration: everything but version and time. */
export function servedContent(config: GatewayConfig): Desired {
  const { format: _format, version: _version, issuedAt: _issuedAt, ...content } = config;
  return content;
}

/** A change would leave the configuration unusable; nothing was saved. */
export class ConfigInvalidError extends Error {
  readonly problem: string;
  readonly routeId: string | null;
  constructor(problem: string, routeId: string | null) {
    super(`Gateway configuration rejected: ${routeId ? `${routeId}: ` : ""}${problem}`);
    this.problem = problem;
    this.routeId = routeId;
  }
}

export type Compiled = {
  /** The newest signed version after this change; null while the gateway is not configured. */
  version: number | null;
  /** A new version was signed. */
  signed: boolean;
  /** Routes left out because they break a rule this change did not touch, with the reason. */
  skipped: { routeId: string; code: string }[];
};

/** Saved but not served until it does: a Service name that does not resolve (yet). */
const WAITING = new Set(["service_not_found"]);

/** The Service names a configuration routes to, as resolved now. */
export async function desiredResolutions(
  desired: Desired,
  resolver: ServiceResolver = serviceResolver,
): Promise<ServiceResolutions> {
  const names = serviceNames(
    desired.routes.map((route) => (route.upstream.kind === "address" ? route.upstream.host : null)),
  );
  return names.length ? resolver.resolve(names) : new Map();
}

/**
 * Settles which routes the next configuration serves. Global problems, and problems of the
 * routes this change touched, refuse the change. A route this change did not touch that no
 * longer passes (say, an operator blocked its address since) is left out, so one stale route
 * never freezes everyone else's changes; the sync status reports it. A Service name that does
 * not resolve is left out too, touched or not: it was saved on purpose and is served once the
 * Service exists (the 30-second reconcile compiles it in).
 */
export function settle(
  desired: Desired,
  blocked: string | undefined,
  touched: readonly string[],
  resolutions: ServiceResolutions = new Map(),
): { config: Desired; skipped: Compiled["skipped"] } {
  const blocks = parseCidrList(blocked);
  desired = withoutRefusedCandidates(desired, blocks);
  const issues = configIssues(desired, blocks, resolutions);
  if (issues.global.length) throw new ConfigInvalidError(issues.global[0]!, null);
  const own = issues.routes.find(
    (issue) => touched.includes(issue.routeId) && !WAITING.has(issue.code),
  );
  if (own) throw new ConfigInvalidError(own.code, own.routeId);
  const skipped = new Map<string, string>();
  for (const issue of issues.routes)
    if (!skipped.has(issue.routeId)) skipped.set(issue.routeId, issue.code);
  return {
    config: { ...desired, routes: desired.routes.filter((route) => !skipped.has(route.id)) },
    skipped: [...skipped].map(([routeId, code]) => ({ routeId, code })),
  };
}

/**
 * Machine routes whose direct candidate no longer passes the upstream rules (a network was
 * removed or blocked after Connect reported it) are signed without it: they keep working
 * through the relay, and Portal never signs an address it would refuse.
 */
export function withoutRefusedCandidates(desired: Desired, blocked: readonly Cidr[]): Desired {
  const approved = desired.networks
    .map(parseCidr)
    .filter((network): network is Cidr => network !== null);
  return {
    ...desired,
    routes: desired.routes.map((route) => {
      const upstream = route.upstream;
      if (
        upstream.kind !== "machine" ||
        upstream.directCandidate === undefined ||
        !candidateProblem(upstream.directCandidate, approved, blocked, desired.allowAnyUpstream)
      )
        return route;
      const { directCandidate: _refused, ...rest } = upstream;
      return { ...route, upstream: rest };
    }),
  };
}

/**
 * Checks a change before it commits, without the compile lock: the gateway-wide rules and the
 * rules of the routes it touched, as settle() would apply them. Throws ConfigInvalidError. The
 * compile that follows the commit leaves out any route that a concurrent change made invalid.
 */
export async function checkChange(
  tx: Prisma.TransactionClient,
  config: Config,
  touched: readonly string[],
  resolver?: ServiceResolver,
): Promise<void> {
  const suffixes = routeSuffixes(config);
  if (!suffixes || !compilable(config)) return;
  const desired = await desiredConfig(tx, suffixes, config.GATEWAY_ALLOW_ANY_UPSTREAM, touched);
  settle(
    desired,
    config.GATEWAY_BLOCKED_CIDRS,
    touched,
    await desiredResolutions(desired, resolver),
  );
}

/** Whether Portal can sign configurations: a suffix, the signing key and the agent token. */
export function compilable(config: Config): boolean {
  return Boolean(
    routeSuffixes(config) && config.GATEWAY_CONFIG_SIGNING_KEY && config.GATEWAY_AGENT_TOKEN,
  );
}

export async function latestVersion(db: Client): Promise<number | null> {
  return (
    (
      await db.gatewayConfigVersion.findFirst({
        orderBy: { version: "desc" },
        select: { version: true },
      })
    )?.version ?? null
  );
}

/**
 * Compiles the desired configuration inside the caller's transaction and signs a new version
 * when the served content differs from the newest one. A transaction-scoped advisory lock
 * serializes compiles across replicas; read committed after the lock sees every earlier commit,
 * so the newest version always contains every committed change. Throws ConfigInvalidError.
 */
export async function compileInTx(
  tx: Prisma.TransactionClient,
  config: Config,
  options: { actorId: string | null; touched: readonly string[]; resolver?: ServiceResolver },
  now = new Date(),
): Promise<Compiled> {
  const suffixes = routeSuffixes(config);
  const signingKey = config.GATEWAY_CONFIG_SIGNING_KEY;
  if (!suffixes || !signingKey || !compilable(config))
    return { version: await latestVersion(tx), signed: false, skipped: [] };
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('gateway_config'))::text`;
  const desired = await desiredConfig(tx, suffixes, config.GATEWAY_ALLOW_ANY_UPSTREAM);
  const { config: content, skipped } = settle(
    desired,
    config.GATEWAY_BLOCKED_CIDRS,
    options.touched,
    await desiredResolutions(desired, options.resolver),
  );
  const latest = await tx.gatewayConfigVersion.findFirst({ orderBy: { version: "desc" } });
  const previous = latest ? publishedContent(latest.body) : null;
  if (latest && previous === canonicalJson(content))
    return { version: latest.version, signed: false, skipped };
  const version = (latest?.version ?? 0) + 1;
  const body = canonicalJson(
    gatewayConfigSchema.parse({ format: 2, version, issuedAt: now.toISOString(), ...content }),
  );
  await tx.gatewayConfigVersion.create({
    data: { version, body, signature: signConfig(body, signingKey), publishedBy: options.actorId },
  });
  return { version, signed: true, skipped };
}

/** The canonical served content of a stored body; null when it cannot be read (then re-sign). */
function publishedContent(body: string): string | null {
  try {
    return canonicalJson(servedContent(parseGatewayConfig(JSON.parse(body))));
  } catch {
    return null;
  }
}

export type UnappliedChanges = {
  /** Suffixes, networks or the upstream policy differ. */
  global: boolean;
  routes: { routeId: string; host: string; kind: "added" | "removed" | "changed" }[];
};

/**
 * What the desired configuration would change against the newest signed one: before auto-apply
 * these were saved but unpublished drafts. Used by the cutover check.
 */
export function unappliedChanges(
  published: GatewayConfig | null,
  desired: Desired,
): UnappliedChanges {
  const before = published ? servedContent(published) : null;
  const global =
    !before ||
    canonicalJson({ ...before, routes: [] }) !== canonicalJson({ ...desired, routes: [] });
  const old = new Map((before?.routes ?? []).map((route) => [route.id, route]));
  const routes: UnappliedChanges["routes"] = [];
  for (const route of desired.routes) {
    const previous = old.get(route.id);
    old.delete(route.id);
    if (!previous) routes.push({ routeId: route.id, host: route.host, kind: "added" });
    else if (canonicalJson(previous) !== canonicalJson(route))
      routes.push({ routeId: route.id, host: route.host, kind: "changed" });
  }
  for (const route of old.values())
    routes.push({ routeId: route.id, host: route.host, kind: "removed" });
  return { global: global && (Boolean(before) || desired.routes.length > 0), routes };
}
