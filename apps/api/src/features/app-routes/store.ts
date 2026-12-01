import type { z } from "@hono/zod-openapi";
import { routeHost, type RouteSuffixes } from "./suffixes.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import type { appRouteInputSchema } from "./contracts.ts";
import {
  HOSTNAME_LABEL,
  parseGatewayConfig,
  RULE_PREFIX,
  TOKEN_HEADER,
  parseCidr,
  parseCidrList,
  RESERVED_LABELS,
  targetProblem,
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

type UpstreamColumns = Pick<
  RouteRecord,
  "upstreamScheme" | "upstreamHost" | "upstreamPort" | "upstreamInsecure"
>;

/** The stored IP upstream; null for a machine route. */
export function storedUpstream(record: UpstreamColumns) {
  return record.upstreamScheme && record.upstreamHost && record.upstreamPort
    ? {
        scheme: record.upstreamScheme as "http" | "https",
        host: record.upstreamHost,
        port: record.upstreamPort,
        insecure: record.upstreamInsecure,
      }
    : null;
}

/** The stored machine target; null for an IP route. */
export function storedMachine(
  record: Pick<RouteRecord, "machineId" | "machineService" | "machineMode">,
) {
  return record.machineId && record.machineService && record.machineMode
    ? { machineId: record.machineId, service: record.machineService, mode: record.machineMode }
    : null;
}

/** Columns for a route's target: the IP upstream or the machine service, the other cleared. */
export function targetColumns(input: Pick<RouteInput, "upstream" | "machine">) {
  const machine = input.machine ?? null;
  return {
    upstreamScheme: input.upstream?.scheme ?? null,
    upstreamHost: input.upstream?.host ?? null,
    upstreamPort: input.upstream?.port ?? null,
    upstreamInsecure: input.upstream?.scheme === "https" && input.upstream.insecure,
    machineId: machine?.machineId ?? null,
    machineService: machine?.service ?? null,
    machineMode: machine?.mode ?? null,
  };
}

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
    upstream: storedUpstream(record),
    machine:
      record.machineId && record.machineService && record.machineMode
        ? {
            machineId: record.machineId,
            service: record.machineService,
            mode: record.machineMode,
            directCandidate: record.machineDirectCandidate,
          }
        : null,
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
  | "invalid_target"
  | "service_not_public"
  | "machine_owner_required"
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
  // Exactly one target: an IP upstream or a machine service.
  if ((input.upstream === null) === ((input.machine ?? null) === null))
    return { problem: "invalid_target" };
  if (input.upstream) {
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
  }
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
