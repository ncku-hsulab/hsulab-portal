import type { z } from "@hono/zod-openapi";
import { inputAddress, routeAddress, routeHost, routeUrl, type RouteSuffixes } from "./suffixes.ts";
import { customHostProblem, type CustomHostProblem } from "./custom-hosts.ts";
import type { PrefixProblem } from "./personal-prefix.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import type { accessPolicySchema, appRouteInputSchema, legacyAccessSchema } from "./contracts.ts";
import {
  HOSTNAME_LABEL,
  parseGatewayConfig,
  RULE_PREFIX,
  TOKEN_HEADER,
  parseCidr,
  parseCidrList,
  RESERVED_LABELS,
  normalizeUpstreamHost,
  serviceNames,
  upstreamProblem,
} from "./gateway-config.ts";
import { serviceResolver, type ServiceResolver } from "./cluster-dns.ts";
import type { MachineWait } from "./machine-target.ts";

export type AccessPolicy = z.infer<typeof accessPolicySchema>;
export type LegacyAccess = z.infer<typeof legacyAccessSchema>;
export type RawInput = Omit<z.infer<typeof appRouteInputSchema>, "lease" | "leaseDevice">;
/** A route as stored and validated: `access` is always the policy object. */
export type RouteInput = Omit<RawInput, "access" | "accessPolicy"> & {
  access: AccessPolicy;
  /** MEMBER: the username the name lives under (set by the server, never sent). */
  namespace?: string | undefined;
};

/**
 * The policy an older client's single value means. Externals keep their current setting, so a
 * CLI that only knows the old values never turns them off by accident.
 */
export function policyFromLegacy(
  access: LegacyAccess,
  current: AccessPolicy | null = null,
): AccessPolicy {
  return {
    mode: access === "PUBLIC" ? "PUBLIC" : "SIGN_IN",
    members: { enabled: true, rolesOnly: access === "SSO_ROLES" },
    externals: { enabled: current?.externals.enabled ?? false },
  };
}

/** The single value older clients read. */
export function legacyAccess(policy: AccessPolicy): LegacyAccess {
  if (policy.mode === "PUBLIC") return "PUBLIC";
  return policy.members.enabled && !policy.members.rolesOnly ? "SSO" : "SSO_ROLES";
}

/** The input as stored, or null when it says neither `accessPolicy` nor `access`. */
export function normalizeInput(raw: RawInput): RouteInput | null {
  const { access, accessPolicy, ...rest } = raw;
  const policy = accessPolicy ?? (access ? policyFromLegacy(access) : null);
  return policy ? { ...rest, access: policy } : null;
}

/** The stored policy of a route. */
export function storedPolicy(
  record: Pick<
    RouteRecord,
    "accessMode" | "membersEnabled" | "memberRolesOnly" | "memberIds" | "externalsEnabled"
  >,
): AccessPolicy {
  return {
    mode: record.accessMode,
    members: {
      enabled: record.membersEnabled,
      rolesOnly: record.memberRolesOnly,
      ...(record.memberIds?.length ? { userIds: record.memberIds } : {}),
    },
    externals: { enabled: record.externalsEnabled },
  };
}

/** The route columns for a policy. */
export function policyColumns(policy: AccessPolicy) {
  return {
    accessMode: policy.mode,
    membersEnabled: policy.members.enabled,
    memberRolesOnly: policy.members.rolesOnly,
    memberIds: policy.members.userIds ?? [],
    externalsEnabled: policy.externals.enabled,
  };
}
type Client = Db | Prisma.TransactionClient;

export const routeInclude = {
  rules: { orderBy: { position: "asc" } },
  application: {
    include: {
      roles: { include: { role: true } },
      directoryRoles: { include: { role: true } },
      ownerRole: { select: { id: true, key: true, label: true } },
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
    upstreamHost: input.upstream ? normalizeUpstreamHost(input.upstream.host) : null,
    upstreamPort: input.upstream?.port ?? null,
    upstreamInsecure: input.upstream?.scheme === "https" && input.upstream.insecure,
    machineId: machine?.machineId ?? null,
    machineService: machine?.service ?? null,
    machineMode: machine?.mode ?? null,
  };
}

/**
 * `wait`: why the route waits for its machine (machineWait), null when nothing on Portal's side
 * holds it back. Whether every gateway loaded it is the sync status.
 */
export function routeView(
  record: RouteRecord,
  suffixes: RouteSuffixes | null,
  wait: MachineWait | null,
) {
  return {
    id: record.id,
    revision: record.revision,
    applicationId: record.applicationId,
    name: record.application.name,
    hostnameLabel: record.hostnameLabel,
    ingress: record.ingress,
    zone: record.zone,
    namespace: record.namespace,
    hostname: suffixes ? routeHost(suffixes, record) : (record.customHost ?? record.hostnameLabel),
    customHost: record.customHost,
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
    accessPolicy: storedPolicy(record),
    access: legacyAccess(storedPolicy(record)),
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
      audience: rule.audience,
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
    status: wait ? ("waiting_machine" as const) : ("live" as const),
    statusReason: wait,
    updatedAt: record.updatedAt.toISOString(),
  };
}

export type InputProblem =
  | "invalid_hostname"
  | "reserved_hostname"
  | "zone_unavailable"
  | "zone_admin_only"
  | "zone_needs_owner"
  /** A member route may not point at lab infrastructure (LAB_INFRA_RANGES). */
  | "member_upstream_refused"
  /** Personal prefix (個人網址) rules, personal-prefix.ts: its format, reserved names, holders. */
  | PrefixProblem
  /** A LAB route's label is some member's personal prefix (creating or renaming it). */
  | "label_is_prefix"
  /** Moving a route into INFRA (or creating one there): its app's owner is not an administrator. */
  | "infra_owner_admin_only"
  | "infra_needs_sign_in"
  | CustomHostProblem
  | "custom_host_admin_only"
  | "custom_host_unavailable"
  | "invalid_target"
  | "service_not_public"
  | "machine_owner_required"
  | "not_ip"
  | "blocked_target"
  | "network_not_approved"
  | "service_not_found"
  | "invalid_source_allowlist"
  | "unknown_role"
  | "invalid_members"
  | "roles_required"
  | "audience_required"
  | "invalid_rule"
  | "duplicate_rule"
  | "invalid_token_header";

/**
 * Why a route cannot have this custom domain, or null: the host's own rules, and the WAN
 * ingress (its DNS points at the public address, where only the WAN entrance listens).
 */
export function customHostInputProblem(
  host: string,
  ingress: RouteInput["ingress"],
  options: { suffixes: RouteSuffixes; portalHost: string; reservedHosts?: readonly string[] },
): CustomHostProblem | null {
  const problem = customHostProblem(host, {
    suffixes: [
      options.suffixes.wan,
      options.suffixes.internal,
      ...(options.suffixes.infra ? [options.suffixes.infra] : []),
    ],
    reserved: [...(options.reservedHosts ?? []), options.portalHost],
  });
  if (problem) return problem;
  return ingress === "WAN" ? null : "custom_host_needs_wan";
}

/**
 * Checks a complete route against the approved networks, blocked ranges and known roles.
 * Returns the normalized client allowlist, or the first problem. A Service name that does not
 * resolve is saved (it is left out of the gateway until it does); any other target problem
 * refuses the change.
 */
export async function checkRouteInput(
  db: Client,
  input: RouteInput,
  options: {
    suffixes: RouteSuffixes;
    portalHost: string;
    /** Hosts the platform serves itself (reservedHosts). */
    reservedHosts?: readonly string[];
    blocked: string | undefined;
    allowAnyUpstream?: boolean;
    resolver?: ServiceResolver;
  },
): Promise<{ sourceAllowlist: string[] } | { problem: InputProblem }> {
  // Any domain outside the suffixes and the platform's own hosts; who may set it, whether it is
  // free and whether its DNS points here are the change service's checks.
  if (input.customHost != null) {
    const problem = customHostInputProblem(input.customHost, input.ingress, options);
    if (problem) return { problem };
  }
  const zone = input.zone ?? "LAB";
  if (zone === "INFRA" && !options.suffixes.infra) return { problem: "zone_unavailable" };
  if (zone === "MEMBER" && !HOSTNAME_LABEL.test(input.namespace ?? ""))
    return { problem: "zone_unavailable" };
  // Infrastructure is never open to anyone: every visitor signs in.
  if (zone === "INFRA" && input.access.mode === "PUBLIC") return { problem: "infra_needs_sign_in" };
  const host = routeAddress(options.suffixes, inputAddress(input));
  if (host === null) return { problem: "zone_unavailable" };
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
    const names = serviceNames([input.upstream.host]);
    const resolutions = names.length
      ? await (options.resolver ?? serviceResolver).resolve(names)
      : new Map();
    const target = upstreamProblem(
      input.upstream.host,
      networks,
      parseCidrList(options.blocked),
      options.allowAnyUpstream,
      resolutions,
    );
    if (target && target !== "service_not_found") return { problem: target };
  }
  const sourceAllowlist: string[] = [];
  for (const value of input.sourceAllowlist) {
    const parsed = parseCidr(
      value.includes("/") ? value : `${value}/${value.includes(":") ? 128 : 32}`,
    );
    if (!parsed) return { problem: "invalid_source_allowlist" };
    if (!sourceAllowlist.includes(parsed.text)) sourceAllowlist.push(parsed.text);
  }
  // Signing in needs someone who may sign in; members limited to roles need a role.
  if (
    input.access.mode === "SIGN_IN" &&
    !input.access.members.enabled &&
    !input.access.externals.enabled
  )
    return { problem: "audience_required" };
  if (
    input.access.members.enabled &&
    input.access.members.rolesOnly &&
    !input.access.members.userIds &&
    input.accessRoles.length === 0
  )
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
 * The Portal application that lists the route and carries its member roles. The roles are kept
 * in every mode (so switching loses nothing) but only enforced while members are limited to
 * them; 免登入 routes are bookmarks in the app list.
 */
export function applicationData(input: RouteInput, suffixes: RouteSuffixes) {
  return {
    name: input.name,
    category: input.category,
    // Empty for a route with no address; the app list then shows no link (never `https:///`).
    url: routeUrl(suffixes, inputAddress(input)) ?? "",
    type: input.access.mode === "PUBLIC" ? ("BOOKMARK" as const) : ("FORWARD_AUTH" as const),
    enabled: input.enabled,
    listed: input.listed,
    anyAccount: input.access.members.enabled && !input.access.members.rolesOnly,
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
      audience: rule.audience ?? "ANY",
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
