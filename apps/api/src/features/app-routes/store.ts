import type { z } from "@hono/zod-openapi";
import { routeHost, type RouteSuffixes } from "./suffixes.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import type { appRouteInputSchema } from "./contracts.ts";
import {
  configProblems,
  gatewayConfigSchema,
  HOSTNAME_LABEL,
  parseGatewayConfig,
  RULE_PREFIX,
  TOKEN_HEADER,
  parseCidr,
  parseCidrList,
  RESERVED_LABELS,
  targetProblem,
  type GatewayConfig,
  type GatewayRoute,
  type Requirement,
} from "./gateway-config.ts";

export type RouteInput = Omit<z.infer<typeof appRouteInputSchema>, "lease" | "leaseDevice">;
type Client = Db | Prisma.TransactionClient;

export const routeInclude = {
  rules: { orderBy: { position: "asc" } },
  application: {
    include: {
      roles: { include: { role: true } },
      directoryRoles: { include: { role: true } },
    },
  },
} as const;
export type RouteRecord = Prisma.AppRouteGetPayload<{ include: typeof routeInclude }>;

export function routeView(record: RouteRecord, suffixes: RouteSuffixes | null) {
  return {
    id: record.id,
    revision: record.revision,
    applicationId: record.applicationId,
    name: record.application.name,
    hostnameLabel: record.hostnameLabel,
    ingress: record.ingress,
    hostname: suffixes
      ? routeHost(suffixes, record.hostnameLabel, record.ingress)
      : record.hostnameLabel,
    upstream: {
      scheme: record.upstreamScheme as "http" | "https",
      host: record.upstreamHost,
      port: record.upstreamPort,
      insecure: record.upstreamInsecure,
    },
    enabled: record.enabled,
    access: record.access,
    accessRoles: record.application.roles.map((row) => row.role.key),
    sourceAllowlist: record.sourceAllowlist,
    listed: record.application.listed,
    directoryRoles: record.application.directoryRoles.map((row) => row.role.key),
    category: record.application.category,
    rules: record.rules.map((rule) => ({
      id: rule.id,
      prefix: rule.prefix,
      methods: rule.methods as NonNullable<RouteInput["rules"]>[number]["methods"],
      mode: rule.mode,
    })),
    tokenHeader: record.tokenHeader,
    lease: record.leaseKind
      ? {
          kind: record.leaseKind,
          expiresAt: record.leaseExpiresAt?.toISOString() ?? null,
          lastSeenAt: record.lastSeenAt?.toISOString() ?? null,
          device: record.leaseDevice,
        }
      : null,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export type InputProblem =
  | "invalid_hostname"
  | "reserved_hostname"
  | "not_ip"
  | "blocked_target"
  | "network_not_approved"
  | "invalid_source_allowlist"
  | "unknown_role"
  | "roles_required"
  | "invalid_rule"
  | "duplicate_rule"
  | "invalid_token_header";

/**
 * Checks a complete route against the approved networks, blocked ranges and known roles.
 * Returns the normalized client allowlist, or the first problem.
 */
export async function checkRouteInput(
  db: Client,
  input: RouteInput,
  options: {
    suffixes: RouteSuffixes;
    portalHost: string;
    blocked: string | undefined;
    allowAnyUpstream?: boolean;
  },
): Promise<{ sourceAllowlist: string[] } | { problem: InputProblem }> {
  const host = routeHost(options.suffixes, input.hostnameLabel, input.ingress);
  if (!HOSTNAME_LABEL.test(input.hostnameLabel) || host.length > 253)
    return { problem: "invalid_hostname" };
  if (RESERVED_LABELS.has(input.hostnameLabel) || host === options.portalHost)
    return { problem: "reserved_hostname" };
  const networks = (await db.upstreamNetwork.findMany({ select: { cidr: true } }))
    .map((network) => parseCidr(network.cidr))
    .filter((network) => network !== null);
  const target = targetProblem(
    input.upstream.host,
    networks,
    parseCidrList(options.blocked),
    options.allowAnyUpstream,
  );
  if (target) return { problem: target };
  const sourceAllowlist: string[] = [];
  for (const value of input.sourceAllowlist) {
    const parsed = parseCidr(
      value.includes("/") ? value : `${value}/${value.includes(":") ? 128 : 32}`,
    );
    if (!parsed) return { problem: "invalid_source_allowlist" };
    if (!sourceAllowlist.includes(parsed.text)) sourceAllowlist.push(parsed.text);
  }
  if (input.access === "SSO_ROLES" && input.accessRoles.length === 0)
    return { problem: "roles_required" };
  const seen = new Set<string>();
  for (const rule of input.rules ?? []) {
    if (
      !RULE_PREFIX.test(rule.prefix) ||
      rule.prefix === "/_hsulab" ||
      rule.prefix.startsWith("/_hsulab/") ||
      rule.prefix.split("/").some((part) => part === "." || part === "..")
    )
      return { problem: "invalid_rule" };
    const key = `${rule.prefix} ${[...new Set(rule.methods)].sort().join(",")}`;
    if (seen.has(key)) return { problem: "duplicate_rule" };
    seen.add(key);
  }
  if (input.tokenHeader != null && !TOKEN_HEADER.test(input.tokenHeader))
    return { problem: "invalid_token_header" };
  const keys = [...new Set([...input.accessRoles, ...input.directoryRoles])];
  if ((await db.role.count({ where: { key: { in: keys } } })) !== keys.length)
    return { problem: "unknown_role" };
  return { sourceAllowlist };
}

/**
 * The Portal application that lists the route and carries its SSO rules. Access roles are kept
 * in every mode (so switching modes loses nothing) but only enforced for SSO_ROLES: SSO sets
 * anyAccount, and public routes are bookmarks that never reach forward-auth.
 */
export function applicationData(input: RouteInput, suffixes: RouteSuffixes) {
  return {
    name: input.name,
    category: input.category,
    url: `https://${routeHost(suffixes, input.hostnameLabel, input.ingress)}/`,
    type: input.access === "PUBLIC" ? ("BOOKMARK" as const) : ("FORWARD_AUTH" as const),
    enabled: input.enabled,
    listed: input.listed,
    anyAccount: input.access === "SSO",
  };
}

const RULE_REQUIREMENTS = {
  PUBLIC: "PUBLIC",
  SSO: "SIGN_IN",
  SSO_OR_TOKEN: "SIGN_IN_OR_TOKEN",
  TOKEN: "TOKEN",
} as const satisfies Record<RouteRecord["rules"][number]["mode"], Requirement>;
/** The publish view keeps the names the route editor uses. */
const REQUIREMENT_LABELS = {
  PUBLIC: "PUBLIC",
  SIGN_IN: "SSO",
  SIGN_IN_OR_TOKEN: "SSO_OR_TOKEN",
  TOKEN: "TOKEN",
} as const satisfies Record<Requirement, string>;

/** What the gateway should serve right now, without version or time. */
export async function desiredConfig(
  db: Client,
  suffixes: RouteSuffixes,
  allowAnyUpstream = false,
): Promise<
  Pick<GatewayConfig, "suffix" | "internalSuffix" | "networks" | "routes" | "allowAnyUpstream">
> {
  const [networks, routes] = await Promise.all([
    db.upstreamNetwork.findMany({ orderBy: { cidr: "asc" }, select: { cidr: true } }),
    db.appRoute.findMany({
      orderBy: { hostnameLabel: "asc" },
      include: { rules: { orderBy: { position: "asc" } } },
    }),
  ]);
  return {
    suffix: suffixes.wan,
    // Sent only when it differs, so agents without the field keep accepting the config.
    ...(suffixes.internal !== suffixes.wan ? { internalSuffix: suffixes.internal } : {}),
    allowAnyUpstream,
    networks: networks.map((network) => network.cidr),
    routes: routes.map((route): GatewayRoute => ({
      id: route.id,
      host: routeHost(suffixes, route.hostnameLabel, route.ingress),
      enabled: route.enabled,
      ingress: route.ingress,
      upstream: {
        kind: "address",
        scheme: route.upstreamScheme as "http" | "https",
        host: route.upstreamHost,
        port: route.upstreamPort,
        insecure: route.upstreamInsecure,
      },
      // Roles (SSO_ROLES) travel in the access state; the configuration only says "sign in".
      access: {
        mode: route.access === "PUBLIC" ? "PUBLIC" : "SIGN_IN",
        members: true,
        externals: false,
      },
      sourceAllowlist: route.sourceAllowlist,
      rules: route.rules.map((rule) => ({
        id: rule.id,
        prefix: rule.prefix,
        methods: [...rule.methods].sort() as GatewayRoute["rules"][number]["methods"],
        requirement: RULE_REQUIREMENTS[rule.mode],
        audience: "ANY",
      })),
      tokenHeader: route.tokenHeader,
    })),
  };
}

/** Rows for a route's rules, in order; replaces the existing ones. */
export function ruleRows(input: RouteInput) {
  return {
    deleteMany: {},
    create: (input.rules ?? []).map((rule, position) => ({
      prefix: rule.prefix,
      methods: [...new Set(rule.methods)].sort(),
      mode: rule.mode,
      position,
    })),
  };
}

/** The last published configuration, parsed. */
export async function latestPublished(db: Client) {
  const latest = await db.gatewayConfigVersion.findFirst({ orderBy: { version: "desc" } });
  if (!latest) return null;
  return { ...latest, config: parseGatewayConfig(JSON.parse(latest.body)) };
}

/** Each gateway-relevant field as short, language-neutral display text. */
const routeFields = (route: GatewayRoute): Record<string, string> => ({
  hostname: route.host,
  ingress: route.ingress,
  enabled: route.enabled ? "on" : "off",
  upstream: `${route.upstream.scheme}://${route.upstream.host.includes(":") ? `[${route.upstream.host}]` : route.upstream.host}:${route.upstream.port}${route.upstream.insecure ? " (insecure)" : ""}`,
  access: route.access.mode === "PUBLIC" ? "PUBLIC" : "SSO",
  sourceAllowlist: route.sourceAllowlist.join(", "),
  rules: route.rules
    .map(
      (rule) =>
        `${rule.prefix}${rule.methods.length ? ` ${rule.methods.join("/")}` : ""} ${REQUIREMENT_LABELS[rule.requirement]}`,
    )
    .join("; "),
  tokenHeader: route.tokenHeader ?? "Authorization",
});

type Change = {
  routeId: string;
  hostname: string;
  kind: "added" | "removed" | "changed";
  fields: string[];
  details: { field: string; from: string | null; to: string | null }[];
};

/** Per-route differences between what is published and what publishing now would serve. */
export function gatewayChanges(
  published: Pick<GatewayConfig, "routes"> | null,
  desired: Pick<GatewayConfig, "routes">,
): Change[] {
  const before = new Map((published?.routes ?? []).map((route) => [route.id, route]));
  const changes: Change[] = [];
  for (const route of desired.routes) {
    const old = before.get(route.id);
    before.delete(route.id);
    const next = routeFields(route);
    if (!old) {
      changes.push({
        routeId: route.id,
        hostname: route.host,
        kind: "added",
        fields: [],
        details: Object.entries(next).map(([field, to]) => ({ field, from: null, to })),
      });
      continue;
    }
    const previous = routeFields(old);
    const details = Object.keys(next)
      .filter((field) => previous[field] !== next[field])
      .map((field) => ({ field, from: previous[field] ?? null, to: next[field] ?? null }));
    if (details.length)
      changes.push({
        routeId: route.id,
        hostname: route.host,
        kind: "changed",
        fields: details.map((detail) => detail.field),
        details,
      });
  }
  for (const route of before.values())
    changes.push({
      routeId: route.id,
      hostname: route.host,
      kind: "removed",
      fields: [],
      details: Object.entries(routeFields(route)).map(([field, from]) => ({
        field,
        from,
        to: null,
      })),
    });
  return changes;
}

/** A complete, validated configuration for the next version (throws if any invariant fails). */
export function nextConfig(
  desired: Pick<
    GatewayConfig,
    "suffix" | "internalSuffix" | "networks" | "routes" | "allowAnyUpstream"
  >,
  version: number,
  blocked: string | undefined,
): GatewayConfig {
  const config: GatewayConfig = {
    format: 2,
    version,
    issuedAt: new Date().toISOString(),
    ...desired,
  };
  const problems = configProblems(gatewayConfigSchema.parse(config), parseCidrList(blocked));
  if (problems.length) throw new Error(`Gateway configuration rejected: ${problems.join("; ")}`);
  return config;
}

type Desired = Pick<
  GatewayConfig,
  "suffix" | "internalSuffix" | "networks" | "routes" | "allowAnyUpstream"
>;

/**
 * Settings outside any one route: suffixes, approved networks and the upstream policy. The
 * first publication sets all of them up.
 */
export function globalGatewayChanged(published: GatewayConfig | null, desired: Desired): boolean {
  return (
    !published ||
    published.suffix !== desired.suffix ||
    (published.internalSuffix ?? null) !== (desired.internalSuffix ?? null) ||
    published.allowAnyUpstream !== (desired.allowAnyUpstream ?? false) ||
    [...published.networks].sort().join() !== [...desired.networks].sort().join()
  );
}

/**
 * Who owns each pending route change. Live routes answer through their app; a removed route
 * answers through the owner its deletion recorded. Unknown owners are null (administrators).
 */
export async function pendingChangeOwners(
  db: Client,
  changes: Pick<Change, "routeId" | "kind">[],
): Promise<Map<string, string | null>> {
  const ids = changes.map((change) => change.routeId);
  const [live, deleted] = await Promise.all([
    db.appRoute.findMany({
      where: { id: { in: ids } },
      select: { id: true, application: { select: { ownerId: true } } },
    }),
    db.auditEvent.findMany({
      where: {
        action: { in: ["app_route.delete", "app_route.lease_expired"] },
        targetType: "app_route",
        targetId: { in: ids },
      },
      orderBy: { createdAt: "desc" },
      select: { targetId: true, detail: true },
    }),
  ]);
  const owners = new Map<string, string | null>();
  for (const route of live) owners.set(route.id, route.application.ownerId);
  for (const event of deleted) {
    if (!event.targetId || owners.has(event.targetId)) continue;
    const detail = event.detail as { ownerId?: unknown } | null;
    owners.set(event.targetId, typeof detail?.ownerId === "string" ? detail.ownerId : null);
  }
  return owners;
}

/**
 * Publishing applies the whole configuration at once, so a member may publish only when every
 * pending change is to a route of an app they own.
 */
export async function othersPending(
  db: Client,
  published: GatewayConfig | null,
  desired: Desired,
  userId: string,
): Promise<boolean> {
  if (globalGatewayChanged(published, desired)) return true;
  const changes = gatewayChanges(published, desired);
  const owners = await pendingChangeOwners(db, changes);
  return changes.some((change) => owners.get(change.routeId) !== userId);
}
