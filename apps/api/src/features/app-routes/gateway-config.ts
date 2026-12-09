import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";

/**
 * The apps-gateway configuration: what Portal signs and the gateway agent verifies and checks
 * again (Traefik rendering is in gateway-routing.ts). Pure functions only, shared by both
 * sides, so a route the API would refuse is also refused at the gateway.
 */

// ── Networks ────────────────────────────────────────────────────────────────

export type Cidr = { family: 4 | 6; base: bigint; prefix: number; text: string };

function ipBits(address: string): { family: 4 | 6; value: bigint } | null {
  const family = isIP(address);
  if (family === 4) {
    const parts = address.split(".").map(Number);
    return {
      family: 4,
      value: parts.reduce((total, part) => (total << 8n) | BigInt(part), 0n),
    };
  }
  if (family === 6) {
    if (address.includes(".") || address.includes("%")) return null; // no embedded IPv4 / zones
    const [head = "", tail = ""] = address.split("::");
    const left = head ? head.split(":") : [];
    const right = address.includes("::") ? (tail ? tail.split(":") : []) : [];
    const groups = address.includes("::")
      ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right]
      : left;
    if (groups.length !== 8) return null;
    return {
      family: 6,
      value: groups.reduce((total, group) => (total << 16n) | BigInt(`0x${group || "0"}`), 0n),
    };
  }
  return null;
}

function formatBits(family: 4 | 6, value: bigint): string {
  if (family === 4)
    return [24n, 16n, 8n, 0n].map((shift) => Number((value >> shift) & 255n)).join(".");
  const groups = Array.from({ length: 8 }, (_, index) =>
    Number((value >> BigInt((7 - index) * 16)) & 0xffffn).toString(16),
  );
  return groups.join(":");
}

/** A network in CIDR form whose address is the network address (no host bits set). */
export function parseCidr(text: string): Cidr | null {
  const match = /^([^/]+)\/(\d{1,3})$/.exec(text.trim());
  if (!match) return null;
  const ip = ipBits(match[1]!);
  const prefix = Number(match[2]);
  if (!ip || prefix > (ip.family === 4 ? 32 : 128)) return null;
  const width = ip.family === 4 ? 32 : 128;
  const hostMask = (1n << BigInt(width - prefix)) - 1n;
  if (ip.value & hostMask) return null;
  return {
    family: ip.family,
    base: ip.value,
    prefix,
    text: `${formatBits(ip.family, ip.value)}/${prefix}`,
  };
}

export function cidrContains(network: Cidr, address: string): boolean {
  const ip = ipBits(address);
  if (!ip || ip.family !== network.family) return false;
  const width = ip.family === 4 ? 32 : 128;
  const shift = BigInt(width - network.prefix);
  return ip.value >> shift === network.base >> shift;
}

export function cidrOverlaps(a: Cidr, b: Cidr): boolean {
  if (a.family !== b.family) return false;
  const width = a.family === 4 ? 32 : 128;
  const shift = BigInt(width - Math.min(a.prefix, b.prefix));
  return a.base >> shift === b.base >> shift;
}

const cidrs = (values: readonly string[]) =>
  values.map((value) => {
    const parsed = parseCidr(value);
    if (!parsed) throw new Error(`Invalid built-in CIDR ${value}`);
    return parsed;
  });

/**
 * The cluster's ingress addresses, one list: the LAN/VPN ingress (.100), the public ingress
 * apps-wan (.101) and the Connect relay (.102). A route to one of them would loop public
 * traffic back into the gateway or the relay. More can be added with GATEWAY_BLOCKED_CIDRS;
 * these can never be unblocked.
 */
export const INGRESS_ADDRESSES = ["10.70.50.100", "10.70.50.101", "10.70.50.102"] as const;

/**
 * Never a route target, whatever is approved: loopback, link-local and cloud metadata,
 * unspecified, multicast, control endpoints and ingress VIPs. Operator blocks always apply.
 */
export const ALWAYS_BLOCKED = cidrs([
  ...INGRESS_ADDRESSES.map((address) => `${address}/32`),
  "0.0.0.0/8",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "240.0.0.0/4",
  "10.43.0.1/32",
  "10.70.50.1/32",
  "100.100.100.200/32",
  "::/128",
  "::1/128",
  "fe80::/10",
  "ff00::/8",
  "::/96",
  "::ffff:0:0/96",
  "64:ff9b::/96",
  "64:ff9b:1::/48",
  "fd00:ec2::254/128",
  "fd20:ce::254/128",
]);

const RESTRICTED_CLUSTER_RANGES = cidrs(["10.42.0.0/16", "10.43.0.0/16"]);

export function parseCidrList(value: string | undefined): Cidr[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const parsed = parseCidr(item);
      if (!parsed) throw new Error(`Invalid CIDR in list: ${item}`);
      return parsed;
    });
}

export type TargetProblem =
  | "not_ip"
  | "blocked_target"
  | "network_not_approved"
  | "service_not_found";

/** Why an upstream IP may not be used, or null when it may. */
export function targetProblem(
  address: string,
  approved: readonly Cidr[],
  blocked: readonly Cidr[] = [],
  allowAnyUpstream = false,
): TargetProblem | null {
  if (!ipBits(address)) return "not_ip";
  if (
    [...ALWAYS_BLOCKED, ...blocked, ...(!allowAnyUpstream ? RESTRICTED_CLUSTER_RANGES : [])].some(
      (network) => cidrContains(network, address),
    )
  )
    return "blocked_target";
  if (!allowAnyUpstream && !approved.some((network) => cidrContains(network, address)))
    return "network_not_approved";
  return null;
}

// ── In-cluster Services ─────────────────────────────────────────────────────

/** The cluster's Service range: a Service name must resolve inside it, and only inside it. */
export const SERVICE_CIDR = cidrs(["10.43.0.0/16"])[0]!;
const DNS_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const SERVICE_NAME = new RegExp(
  `^(${DNS_LABEL})\\.(${DNS_LABEL})\\.svc(?:\\.cluster\\.local)?\\.?$`,
);
/** Namespaces whose Services are never a route target, whatever they resolve to. */
export const RESERVED_NAMESPACES = new Set(["kube-system", "kube-public", "kube-node-lease"]);

/**
 * A Kubernetes Service name, `<svc>.<ns>.svc` or `<svc>.<ns>.svc.cluster.local` (any case),
 * as its stored form `<svc>.<ns>.svc.cluster.local`; null for anything else.
 */
export function serviceName(host: string): { name: string; namespace: string } | null {
  const match = SERVICE_NAME.exec(host.trim().toLowerCase());
  return match ? { name: `${match[1]}.${match[2]}.svc.cluster.local`, namespace: match[2]! } : null;
}

/** An upstream host as stored: Service names in full, anything else as typed. */
export function normalizeUpstreamHost(host: string): string {
  return serviceName(host)?.name ?? host.trim();
}

/**
 * What a Service name resolved to. `alias`: the name answered with a CNAME (an ExternalName
 * Service), never followed. `missing`: no such name (or DNS unreachable with nothing cached).
 */
export type ServiceResolution = { addresses: readonly string[] } | { problem: "missing" | "alias" };
export type ServiceResolutions = ReadonlyMap<string, ServiceResolution>;

/** The Service names among these hosts, in stored form, once each. */
export function serviceNames(hosts: Iterable<string | null | undefined>): string[] {
  const names = new Set<string>();
  for (const host of hosts) {
    const service = host ? serviceName(host) : null;
    if (service) names.add(service.name);
  }
  return [...names];
}

/**
 * Why an upstream host may not be used, or null when it may: an IP as `targetProblem`, or a
 * Service name by what it resolves to right now. Every address of a Service must lie in the
 * Service range and pass every hard block; without `allowAnyUpstream` it must also be in an
 * approved network. A name that does not resolve is `service_not_found`: kept, not served.
 */
export function upstreamProblem(
  host: string,
  approved: readonly Cidr[],
  blocked: readonly Cidr[] = [],
  allowAnyUpstream = false,
  resolutions: ServiceResolutions = new Map(),
): TargetProblem | null {
  const service = serviceName(host);
  if (!service) return targetProblem(host, approved, blocked, allowAnyUpstream);
  if (RESERVED_NAMESPACES.has(service.namespace)) return "blocked_target";
  const resolved = resolutions.get(service.name);
  if (!resolved || ("problem" in resolved && resolved.problem === "missing"))
    return "service_not_found";
  if ("problem" in resolved) return "blocked_target";
  if (!resolved.addresses.length) return "service_not_found";
  for (const address of resolved.addresses) {
    if (!cidrContains(SERVICE_CIDR, address)) return "blocked_target";
    const problem = targetProblem(address, approved, blocked, true);
    if (problem) return problem;
    if (!allowAnyUpstream && !approved.some((network) => cidrContains(network, address)))
      return "network_not_approved";
  }
  return null;
}

/**
 * The addresses traffic for this host goes to: the IP itself, or what a Service name resolved
 * to; null for a name that did not resolve to addresses.
 */
export function hostAddresses(
  host: string,
  resolutions: ServiceResolutions = new Map(),
): readonly string[] | null {
  const service = serviceName(host);
  if (!service) return [host];
  const resolved = resolutions.get(service.name);
  return resolved && "addresses" in resolved && resolved.addresses.length
    ? resolved.addresses
    : null;
}

/** Public/private networks are allowed; wholly forbidden ranges are never useful approvals. */
export function networkProblem(network: Cidr): "blocked" | null {
  return ALWAYS_BLOCKED.some(
    (space) =>
      space.family === network.family &&
      space.prefix <= network.prefix &&
      cidrOverlaps(space, network),
  )
    ? "blocked"
    : null;
}

// ── Configuration ───────────────────────────────────────────────────────────

export const HOSTNAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const RESERVED_LABELS = new Set([
  "admin",
  "api",
  "auth",
  "id",
  "identity",
  "login",
  "portal",
  "portal",
  "sso",
  "www",
  "_hsulab",
]);

/** A custom route host: a full lowercase DNS name (`docs.hsulab.net`). */
export const CUSTOM_HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Path prefixes: start with "/", no trailing "/", plain URL path characters only. */
export const RULE_PREFIX = /^(?:\/[A-Za-z0-9._~@:+-]+)+$/;
export const RULE_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
/** A custom header for access tokens; never one Traefik or the gateway itself relies on. */
export const TOKEN_HEADER = /^X-(?!Forwarded-|Auth-Request-|HsuLab-)[A-Za-z0-9-]{1,48}$/i;

/** What a request on a path needs before it reaches the app. */
export const REQUIREMENTS = ["PUBLIC", "SIGN_IN", "SIGN_IN_OR_TOKEN", "TOKEN"] as const;
export type Requirement = (typeof REQUIREMENTS)[number];
/** Who a sign-in on a path may come from. */
export const AUDIENCES = ["ANY", "MEMBERS", "EXTERNALS"] as const;
export type Audience = (typeof AUDIENCES)[number];

const ruleMethods = z.array(z.enum(RULE_METHODS)).max(RULE_METHODS.length);
const ingressSchema = z.enum(["INTERNAL", "WAN"]);
const sourceAllowlist = z.array(z.string().max(49)).max(64);
const addressFields = {
  scheme: z.enum(["http", "https"]),
  /** An IP, or (format 2 only) a Service name in stored form. */
  host: z.string().max(253),
  port: z.number().int().min(1).max(65535),
  insecure: z.boolean(),
};

/** Format 1, signed before gateway v2. Still accepted from Portal and from the agent's disk. */
const ruleV1Schema = z
  .object({
    id: z.uuid(),
    prefix: z.string().max(200).regex(RULE_PREFIX),
    methods: ruleMethods,
    mode: z.enum(["PUBLIC", "SSO", "SSO_OR_TOKEN", "TOKEN"]),
  })
  .strict();
const routeV1Schema = z
  .object({
    id: z.uuid(),
    host: z.string().max(253),
    ingress: ingressSchema.default("INTERNAL"),
    enabled: z.boolean(),
    upstream: z.object(addressFields).strict(),
    access: z.enum(["PUBLIC", "SSO", "SSO_ROLES"]),
    sourceAllowlist,
    // Added later: older signed versions parse with these defaults.
    rules: z.array(ruleV1Schema).max(50).default([]),
    tokenHeader: z.string().regex(TOKEN_HEADER).nullable().default(null),
  })
  .strict();
export const gatewayConfigV1Schema = z
  .object({
    format: z.literal(1),
    version: z.number().int().positive(),
    issuedAt: z.iso.datetime(),
    suffix: z.string().max(200),
    // Added later and only sent when set: INTERNAL routes live under it, WAN under `suffix`.
    internalSuffix: z.string().max(200).optional(),
    networks: z.array(z.string().max(49)).max(256),
    allowAnyUpstream: z.boolean().default(false),
    routes: z.array(routeV1Schema).max(500),
  })
  .strict();
export type GatewayConfigV1 = z.infer<typeof gatewayConfigV1Schema>;

/** A Connect machine service name (a DNS label, as in the machine policy). */
export const MACHINE_SERVICE = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const MACHINE_MODES = ["auto", "direct", "tunnel"] as const;
export type MachineMode = (typeof MACHINE_MODES)[number];

/**
 * Where a route sends its traffic: a fixed address, or a service on a HsuLab Connect machine.
 * A machine upstream names the machine and service; the gateway reaches it through the relay
 * (whose address is the agent's own setting, never signed config), directly at
 * `directCandidate` (validated like an address upstream, here and again at the agent), or
 * directly with the relay as fallback (`auto`).
 */
const upstreamSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("address"), ...addressFields }).strict(),
  z
    .object({
      kind: z.literal("machine"),
      machineId: z.uuid(),
      service: z.string().regex(MACHINE_SERVICE),
      mode: z.enum(MACHINE_MODES),
      /** `ip:port` or `[ipv6]:port`; absent when there is no direct path. */
      directCandidate: z.string().max(60).optional(),
    })
    .strict(),
]);
export type GatewayUpstream = z.infer<typeof upstreamSchema>;
export type MachineUpstream = Extract<GatewayUpstream, { kind: "machine" }>;

/** `ip:port` or `[ipv6]:port`; null when it is neither. */
export function parseCandidate(value: string): { host: string; port: number } | null {
  const match = /^(?:\[([0-9A-Fa-f:.]+)\]|(\d{1,3}(?:\.\d{1,3}){3})):(\d{1,5})$/.exec(value);
  if (!match) return null;
  const host = match[1] ?? match[2]!;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return null;
  if ((match[1] && isIP(host) !== 6) || (match[2] && isIP(host) !== 4)) return null;
  return { host, port };
}

/**
 * Lab infrastructure no member route may reach (2026-12-09): the management network (PVE, iLO and
 * the switches), the NAS, and the cluster's pod and service ranges. Admin-created LAB and INFRA routes
 * are not limited by this list.
 */
export const LAB_INFRA_RANGES = cidrs([
  "10.70.1.0/24",
  "10.70.0.46/32",
  "10.42.0.0/16",
  "10.43.0.0/16",
]);

/** Whether an IP upstream is lab infrastructure that a member route may not reach. Names are not checked here. */
export function labInfrastructureAddress(host: string): boolean {
  return LAB_INFRA_RANGES.some((network) => cidrContains(network, host));
}

export type CandidateProblem = "invalid_candidate" | TargetProblem;

/** Why a machine's direct candidate may not be used: the same rules as an address upstream. */
export function candidateProblem(
  candidate: string,
  approved: readonly Cidr[],
  blocked: readonly Cidr[] = [],
  allowAnyUpstream = false,
): CandidateProblem | null {
  const parsed = parseCandidate(candidate);
  if (!parsed) return "invalid_candidate";
  return targetProblem(parsed.host, approved, blocked, allowAnyUpstream);
}

/** The IP a route's traffic goes to directly, if any (the relay hop is not one). */
export function directHost(upstream: GatewayUpstream): string | null {
  if (upstream.kind === "address") return upstream.host;
  if (upstream.mode === "tunnel" || !upstream.directCandidate) return null;
  return parseCandidate(upstream.directCandidate)?.host ?? null;
}

const ruleSchema = z
  .object({
    id: z.uuid(),
    prefix: z.string().max(200).regex(RULE_PREFIX),
    methods: ruleMethods,
    requirement: z.enum(REQUIREMENTS),
    audience: z.enum(AUDIENCES),
  })
  .strict();
export type GatewayRule = z.infer<typeof ruleSchema>;

const routeSchema = z
  .object({
    id: z.uuid(),
    host: z.string().max(253),
    ingress: ingressSchema,
    /** Off: the route stays routed and the access check answers with the maintenance page. */
    enabled: z.boolean(),
    upstream: upstreamSchema,
    sourceAllowlist,
    tokenHeader: z.string().regex(TOKEN_HEADER).nullable(),
    /** The route's own requirement (paths without a rule) and which audiences may sign in. */
    access: z
      .object({
        mode: z.enum(["PUBLIC", "SIGN_IN"]),
        members: z.boolean(),
        externals: z.boolean(),
      })
      .strict(),
    rules: z.array(ruleSchema).max(50),
  })
  .strict();
export type GatewayRoute = z.infer<typeof routeSchema>;

/**
 * Format 2: one Traefik router per route, and the path rules are matched by the agent. Every
 * field a route needs is explicit (no defaults), so the signed bytes say exactly what is served.
 */
export const gatewayConfigSchema = z
  .object({
    format: z.literal(2),
    version: z.number().int().positive(),
    issuedAt: z.iso.datetime(),
    suffix: z.string().max(200),
    internalSuffix: z.string().max(200).optional(),
    /**
     * INFRA routes are `<label>.<infraSuffix>` (WAN only). Only sent when set (2026-12-08), so
     * agents without the field keep accepting the config. MEMBER routes need no field: they are
     * `<label>.<namespace>.<suffix>`, two labels under a route suffix.
     */
    infraSuffix: z.string().max(200).optional(),
    /**
     * The custom domains routes use instead of `<label>.<suffix>` (one per route at most).
     * Only sent when there are any, so agents without the field keep accepting the config.
     */
    customHosts: z.array(z.string().max(253)).max(500).optional(),
    /**
     * Member prefix names `<prefix>.<suffix>` whose wildcard DNS records exist (個人網址): a member
     * route under one is served with that wildcard's certificate (DNS-01). Other member routes get
     * a certificate per host. Only sent when there are any, so agents without the field keep
     * accepting the config (its release is gated by gateway-agent-minimum.json).
     */
    memberWildcards: z.array(z.string().max(253)).max(1000).optional(),
    networks: z.array(z.string().max(49)).max(256),
    allowAnyUpstream: z.boolean(),
    routes: z.array(routeSchema).max(500),
  })
  .strict();
export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;

const UPGRADED_MODES = {
  PUBLIC: "PUBLIC",
  SSO: "SIGN_IN",
  SSO_OR_TOKEN: "SIGN_IN_OR_TOKEN",
  TOKEN: "TOKEN",
} as const satisfies Record<
  GatewayConfigV1["routes"][number]["rules"][number]["mode"],
  Requirement
>;

/** A format-1 configuration in format 2, with the same behavior (roles live in the access state). */
export function upgradeConfig(v1: GatewayConfigV1): GatewayConfig {
  return {
    ...v1,
    format: 2,
    routes: v1.routes.map((route) => ({
      id: route.id,
      host: route.host,
      ingress: route.ingress,
      enabled: route.enabled,
      upstream: { kind: "address", ...route.upstream },
      sourceAllowlist: route.sourceAllowlist,
      tokenHeader: route.tokenHeader,
      access: {
        mode: route.access === "PUBLIC" ? "PUBLIC" : "SIGN_IN",
        members: true,
        externals: false,
      },
      rules: route.rules.map((rule) => ({
        id: rule.id,
        prefix: rule.prefix,
        methods: rule.methods,
        requirement: UPGRADED_MODES[rule.mode],
        audience: "ANY",
      })),
    })),
  };
}

/** A signed body of either format, as format 2. Throws when it matches neither. */
export function parseGatewayConfig(raw: unknown): GatewayConfig {
  const format = raw && typeof raw === "object" ? (raw as { format?: unknown }).format : undefined;
  return format === 1
    ? upgradeConfig(gatewayConfigV1Schema.parse(raw))
    : gatewayConfigSchema.parse(raw);
}

const LEGACY_MODES = {
  PUBLIC: "PUBLIC",
  SIGN_IN: "SSO",
  SIGN_IN_OR_TOKEN: "SSO_OR_TOKEN",
  TOKEN: "TOKEN",
} as const satisfies Record<
  Requirement,
  GatewayConfigV1["routes"][number]["rules"][number]["mode"]
>;

/**
 * Format 2 as format 1, for agents of the previous release during a rolling update (remove with
 * the `/config` endpoint). Null when the configuration uses something format 1 cannot say, so an
 * old agent never serves a weaker policy. Format-1 agents read roles from the access state, so
 * "SSO" stands for both SSO modes.
 */
export function legacyConfig(config: GatewayConfig): GatewayConfigV1 | null {
  const expressible = config.routes.every(
    (route) =>
      route.upstream.kind === "address" &&
      route.access.members &&
      !route.access.externals &&
      route.rules.every((rule) => rule.audience === "ANY"),
  );
  if (
    !expressible ||
    config.customHosts?.length ||
    config.infraSuffix ||
    config.memberWildcards?.length
  )
    return null;
  const {
    internalSuffix,
    customHosts: _customHosts,
    infraSuffix: _infra,
    memberWildcards: _members,
    ...rest
  } = config;
  return {
    ...rest,
    ...(internalSuffix !== undefined ? { internalSuffix } : {}),
    format: 1,
    routes: config.routes.map((route) => {
      // Only address upstreams get here (checked above).
      const { kind: _kind, ...upstream } = route.upstream as Extract<
        GatewayUpstream,
        { kind: "address" }
      >;
      return {
        id: route.id,
        host: route.host,
        ingress: route.ingress,
        enabled: route.enabled,
        upstream,
        access: route.access.mode === "PUBLIC" ? "PUBLIC" : "SSO",
        sourceAllowlist: route.sourceAllowlist,
        rules: route.rules.map((rule) => ({
          id: rule.id,
          prefix: rule.prefix,
          methods: rule.methods,
          mode: LEGACY_MODES[rule.requirement],
        })),
        tokenHeader: route.tokenHeader,
      };
    }),
  };
}

/**
 * Whether a host is a zone name: `<label>.<suffix>` (LAB, label not reserved),
 * `<label>.<namespace>.<suffix>` (MEMBER) or, for WAN, `<label>.<infraSuffix>` (INFRA).
 */
function zoneHost(
  host: string,
  ingress: "INTERNAL" | "WAN",
  suffix: string,
  config: Pick<GatewayConfig, "infraSuffix">,
): boolean {
  const under = (parent: string) =>
    host.endsWith(`.${parent}`) ? host.slice(0, -parent.length - 1).split(".") : null;
  const infra = ingress === "WAN" && config.infraSuffix ? under(config.infraSuffix) : null;
  if (infra)
    return infra.length === 1 && HOSTNAME_LABEL.test(infra[0]!) && !RESERVED_LABELS.has(infra[0]!);
  const labels = under(suffix);
  if (!labels || labels.length > 2 || !labels.every((label) => HOSTNAME_LABEL.test(label)))
    return false;
  return labels.length === 2 || !RESERVED_LABELS.has(labels[0]!);
}

/** The suffix a route of this ingress lives under in a signed configuration. */
export const configSuffix = (
  config: Pick<GatewayConfig, "suffix" | "internalSuffix">,
  ingress: "INTERNAL" | "WAN",
) => (ingress === "WAN" ? config.suffix : (config.internalSuffix ?? config.suffix));

export type RouteIssueCode =
  | "host_invalid"
  | "duplicate_host"
  | TargetProblem
  | "source_allowlist_invalid"
  | "duplicate_rule"
  | "rule_dot_segment";
export type RouteIssue = { routeId: string; code: RouteIssueCode; message: string };

/**
 * The invariants, split by what they spoil: `global` problems make the whole configuration
 * unusable, a route issue only that route. Portal refuses to sign either; the agent refuses a
 * configuration with global problems and quarantines routes with issues.
 */
export function configIssues(
  config: Pick<
    GatewayConfig,
    | "suffix"
    | "internalSuffix"
    | "infraSuffix"
    | "customHosts"
    | "memberWildcards"
    | "networks"
    | "allowAnyUpstream"
  > & {
    routes: Pick<
      GatewayRoute,
      "id" | "host" | "ingress" | "upstream" | "sourceAllowlist" | "rules"
    >[];
  },
  blocked: readonly Cidr[] = [],
  resolutions: ServiceResolutions = new Map(),
): { global: string[]; routes: RouteIssue[] } {
  const global: string[] = [];
  const routes: RouteIssue[] = [];
  const networks = config.networks.map(parseCidr);
  if (networks.some((network) => !network || networkProblem(network)))
    global.push("networks: invalid or blocked");
  const approved = networks.filter((network): network is Cidr => Boolean(network));
  // The INFRA suffix may not equal or overlap a route suffix (the agent refuses the whole
  // configuration: its wildcards would be ambiguous). Portal refuses to sign it too (config.ts).
  if (config.infraSuffix)
    for (const suffix of [config.suffix, config.internalSuffix])
      if (
        suffix &&
        (config.infraSuffix === suffix ||
          config.infraSuffix.endsWith(`.${suffix}`) ||
          suffix.endsWith(`.${config.infraSuffix}`))
      )
        global.push("infraSuffix: equal to or overlapping a route suffix");
  const customHosts = new Set(config.customHosts ?? []);
  // A member wildcard name is `<prefix>.<route suffix>`: exactly one label below a suffix. The
  // agent refuses anything else, so Portal never signs it.
  for (const name of config.memberWildcards ?? []) {
    const parent = [config.suffix, config.internalSuffix].find(
      (suffix): suffix is string => suffix !== undefined && name.endsWith(`.${suffix}`),
    );
    const label = parent === undefined ? "" : name.slice(0, -(parent.length + 1));
    if (!parent || !HOSTNAME_LABEL.test(label) || !CUSTOM_HOST.test(name))
      global.push("memberWildcards: not a prefix under a route suffix");
  }
  const suffixes = [
    config.suffix,
    ...(config.internalSuffix ? [config.internalSuffix] : []),
    ...(config.infraSuffix ? [config.infraSuffix] : []),
  ];
  for (const host of customHosts)
    if (
      !CUSTOM_HOST.test(host) ||
      suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
    )
      global.push("customHosts: invalid or under a route suffix");
  const hosts = new Set<string>();
  for (const route of config.routes) {
    const issue = (code: RouteIssueCode, message: string = code) =>
      routes.push({ routeId: route.id, code, message });
    const suffix = configSuffix(config, route.ingress);
    if (!customHosts.has(route.host) && !zoneHost(route.host, route.ingress, suffix, config))
      issue("host_invalid", `host must be <label>[.<namespace>].${suffix} or a custom host`);
    if (hosts.has(route.host)) issue("duplicate_host", "duplicate host");
    hosts.add(route.host);
    // A machine's direct candidate never fails the route: without it the relay still serves
    // it (Portal leaves a failing candidate out; the agent re-checks and falls back).
    if (route.upstream.kind === "address") {
      const target = upstreamProblem(
        route.upstream.host,
        approved,
        blocked,
        config.allowAnyUpstream,
        resolutions,
      );
      if (target) issue(target);
    }
    if (route.sourceAllowlist.some((value) => !parseCidr(value)))
      issue("source_allowlist_invalid", "invalid source allowlist");
    const keys = route.rules.map((rule) => `${rule.prefix} ${[...rule.methods].sort().join(",")}`);
    if (new Set(keys).size !== keys.length) issue("duplicate_rule", "duplicate rule");
    if (
      route.rules.some((rule) =>
        rule.prefix.split("/").some((part) => part === "." || part === ".."),
      )
    )
      issue("rule_dot_segment", "rule prefix with dot segments");
  }
  return { global, routes };
}

/**
 * Checked on both sides: unique hosts under the suffix, strict IP targets (or Service names, by
 * what each side resolves them to) obeying the signed network policy and all hard blocks, plus
 * valid client CIDRs.
 */
export function configProblems(
  config: Parameters<typeof configIssues>[0],
  blocked: readonly Cidr[] = [],
  resolutions: ServiceResolutions = new Map(),
): string[] {
  const { global, routes } = configIssues(config, blocked, resolutions);
  return [...global, ...routes.map((issue) => `${issue.routeId}: ${issue.message}`)];
}

/** Identity headers only the gateway sets; a visitor's copies are always removed. */
export const IDENTITY_HEADERS = [
  "X-Auth-Request-User",
  "X-Auth-Request-Email",
  "X-Auth-Request-Preferred-Username",
  "X-Auth-Request-Name",
  "X-Auth-Request-Groups",
  "X-Auth-Request-Picture",
  "X-Auth-Request-Kind",
  "X-HsuLab-Token-Id",
  "X-HsuLab-Identity",
  "X-HsuLab-Route",
] as const;

/** JSON with object keys sorted at every level: the exact bytes that are signed. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

/** Ed25519 over the canonical body. Keys are base64 DER (PKCS#8 private, SPKI public). */
export function signConfig(body: string, privateKeyBase64: string): string {
  const key = createPrivateKey({
    key: Buffer.from(privateKeyBase64, "base64"),
    format: "der",
    type: "pkcs8",
  });
  return sign(null, Buffer.from(body), key).toString("base64");
}

export function verifyConfig(body: string, signature: string, publicKeyBase64: string): boolean {
  try {
    const key = createPublicKey({
      key: Buffer.from(publicKeyBase64, "base64"),
      format: "der",
      type: "spki",
    });
    return verify(null, Buffer.from(body), key, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
}
