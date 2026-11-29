import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";

/**
 * The apps-gateway configuration: what Portal signs and the gateway agent verifies, checks
 * again and renders for Traefik. Pure functions only, shared by both sides, so a route the
 * API would refuse is also refused at the gateway.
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
 * Never a route target, whatever is approved: loopback, link-local and cloud metadata,
 * unspecified, multicast, control endpoints and ingress VIPs. Operator blocks always apply.
 */
export const ALWAYS_BLOCKED = cidrs([
  "0.0.0.0/8",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "240.0.0.0/4",
  "10.43.0.1/32",
  "10.70.50.1/32",
  "10.70.50.100/32",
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

export type TargetProblem = "not_ip" | "blocked_target" | "network_not_approved";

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

/** Path prefixes: start with "/", no trailing "/", plain URL path characters only. */
export const RULE_PREFIX = /^(?:\/[A-Za-z0-9._~@:+-]+)+$/;
export const RULE_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
/** A custom header for access tokens; never one Traefik or the gateway itself relies on. */
export const TOKEN_HEADER = /^X-(?!Forwarded-|Auth-Request-|HsuLab-)[A-Za-z0-9-]{1,48}$/i;

const ruleSchema = z
  .object({
    id: z.uuid(),
    prefix: z.string().max(200).regex(RULE_PREFIX),
    methods: z.array(z.enum(RULE_METHODS)).max(RULE_METHODS.length),
    mode: z.enum(["PUBLIC", "SSO", "SSO_OR_TOKEN", "TOKEN"]),
  })
  .strict();
export type GatewayRule = z.infer<typeof ruleSchema>;

const routeSchema = z
  .object({
    id: z.uuid(),
    host: z.string().max(253),
    ingress: z.enum(["INTERNAL", "WAN"]).default("INTERNAL"),
    enabled: z.boolean(),
    upstream: z
      .object({
        scheme: z.enum(["http", "https"]),
        host: z.string().max(45),
        port: z.number().int().min(1).max(65535),
        insecure: z.boolean(),
      })
      .strict(),
    access: z.enum(["PUBLIC", "SSO", "SSO_ROLES"]),
    sourceAllowlist: z.array(z.string().max(49)).max(64),
    // Added later: older signed versions parse with these defaults.
    rules: z.array(ruleSchema).max(50).default([]),
    tokenHeader: z.string().regex(TOKEN_HEADER).nullable().default(null),
  })
  .strict();

export const gatewayConfigSchema = z
  .object({
    format: z.literal(1),
    version: z.number().int().positive(),
    issuedAt: z.iso.datetime(),
    suffix: z.string().max(200),
    // Added later and only sent when set: INTERNAL routes live under it, WAN under `suffix`.
    internalSuffix: z.string().max(200).optional(),
    networks: z.array(z.string().max(49)).max(256),
    allowAnyUpstream: z.boolean().default(false),
    routes: z.array(routeSchema).max(500),
  })
  .strict();

export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;

/** The suffix a route of this ingress lives under in a signed configuration. */
export const configSuffix = (
  config: Pick<GatewayConfig, "suffix" | "internalSuffix">,
  ingress: "INTERNAL" | "WAN",
) => (ingress === "WAN" ? config.suffix : (config.internalSuffix ?? config.suffix));
export type GatewayRoute = z.infer<typeof routeSchema>;

/**
 * Checked on both sides: unique hosts under the suffix, strict IP targets obeying the signed
 * network policy and all hard blocks, plus valid client CIDRs.
 */
export function configProblems(config: GatewayConfig, blocked: readonly Cidr[] = []): string[] {
  const problems: string[] = [];
  const networks = config.networks.map(parseCidr);
  if (networks.some((network) => !network || networkProblem(network)))
    problems.push("networks: invalid or blocked");
  const approved = networks.filter((network): network is Cidr => Boolean(network));
  const hosts = new Set<string>();
  for (const route of config.routes) {
    const suffix = configSuffix(config, route.ingress);
    const label = route.host.endsWith(`.${suffix}`) ? route.host.slice(0, -suffix.length - 1) : "";
    if (!HOSTNAME_LABEL.test(label) || RESERVED_LABELS.has(label))
      problems.push(`${route.id}: host must be one label under ${suffix}`);
    if (hosts.has(route.host)) problems.push(`${route.id}: duplicate host`);
    hosts.add(route.host);
    const target = targetProblem(route.upstream.host, approved, blocked, config.allowAnyUpstream);
    if (target) problems.push(`${route.id}: ${target}`);
    if (route.sourceAllowlist.some((value) => !parseCidr(value)))
      problems.push(`${route.id}: invalid source allowlist`);
    const keys = route.rules.map((rule) => `${rule.prefix} ${[...rule.methods].sort().join(",")}`);
    if (new Set(keys).size !== keys.length) problems.push(`${route.id}: duplicate rule`);
    if (
      route.rules.some((rule) =>
        rule.prefix.split("/").some((part) => part === "." || part === ".."),
      )
    )
      problems.push(`${route.id}: rule prefix with dot segments`);
  }
  return problems;
}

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

// ── Traefik ─────────────────────────────────────────────────────────────────

export type RenderOptions = {
  /** The gateway agent's access check/callback endpoint, local or a private Service. */
  authUrl: string;
  /** The agent's own "temporarily unavailable" responder for disabled routes. */
  maintenanceUrl: string;
  certResolver: string;
  wanEnabled?: boolean;
};

const hostRule = (host: string) => `Host(\`${host}\`)`;
const upstreamUrl = (route: GatewayRoute) => {
  const host = route.upstream.host.includes(":") ? `[${route.upstream.host}]` : route.upstream.host;
  return `${route.upstream.scheme}://${host}:${route.upstream.port}`;
};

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
] as const;

/** What a request on this rule needs: "PUBLIC" never reaches the access check. */
export const defaultMode = (route: GatewayRoute) => (route.access === "PUBLIC" ? "PUBLIC" : "SSO");

/** A rule's path as a Traefik matcher: the prefix itself and everything below it. */
const ruleMatcher = (rule: GatewayRule) => {
  const path = `(Path(\`${rule.prefix}\`) || PathPrefix(\`${rule.prefix}/\`))`;
  if (!rule.methods.length) return path;
  return `${path} && (${rule.methods.map((method) => `Method(\`${method}\`)`).join(" || ")})`;
};

/**
 * Traefik dynamic configuration (JSON is valid YAML for the file provider). Each route gets a
 * router per path rule plus its default. Anything not public asks the agent next to Traefik,
 * which answers from memory: no request reaches Portal. The agent's answer replaces the
 * cookie, token and identity headers, so the app never sees gateway credentials.
 */
export function renderTraefik(config: GatewayConfig, options: RenderOptions) {
  if (!options.wanEnabled && config.routes.some((route) => route.ingress === "WAN"))
    throw new Error("wan_ingress_not_configured");
  // Each route's router asks for the wildcard of its own suffix.
  const tlsFor = (route: GatewayRoute) => ({
    certResolver: options.certResolver,
    domains: [{ main: `*.${configSuffix(config, route.ingress)}` }],
  });
  const routers: Record<string, unknown> = {};
  const services: Record<string, unknown> = {
    "gateway-auth": { loadBalancer: { servers: [{ url: options.authUrl }], passHostHeader: true } },
    maintenance: { loadBalancer: { servers: [{ url: options.maintenanceUrl }] } },
  };
  const middlewares: Record<string, unknown> = {};
  const transports: Record<string, unknown> = {
    insecure: { insecureSkipVerify: true },
  };

  for (const route of config.routes) {
    const name = `app-${route.id}`;
    const entryPoints = [route.ingress === "WAN" ? "apps-wan" : "websecure"];
    const allow: string[] = [];
    if (route.sourceAllowlist.length) {
      middlewares[`${name}-allow`] = {
        ipAllowList: { sourceRange: route.sourceAllowlist },
      };
      allow.push(`${name}-allow`);
    }
    if (!route.enabled) {
      routers[name] = {
        rule: hostRule(route.host),
        entryPoints,
        service: "maintenance",
        middlewares: allow,
        tls: tlsFor(route),
      };
      continue;
    }
    services[name] = {
      loadBalancer: {
        servers: [{ url: upstreamUrl(route) }],
        passHostHeader: true,
        ...(route.upstream.scheme === "https" && route.upstream.insecure
          ? { serversTransport: "insecure" }
          : {}),
      },
    };
    const guard = (key: string) => {
      const check = `${name}-check-${key}`;
      middlewares[check] = {
        forwardAuth: {
          address: `${options.authUrl}/check?route=${route.id}&rule=${key}`,
          trustForwardHeader: false,
          authRequestHeaders: [
            "Cookie",
            "Accept",
            "Authorization",
            ...(route.tokenHeader ? [route.tokenHeader] : []),
          ],
          // Each listed header is removed from the request unless the check returns it.
          authResponseHeaders: [
            ...IDENTITY_HEADERS,
            "Cookie",
            "Authorization",
            ...(route.tokenHeader ? [route.tokenHeader] : []),
          ],
          forwardBody: false,
          maxResponseBodySize: 16384,
        },
      };
      return [...allow, check];
    };
    routers[name] = {
      rule: hostRule(route.host),
      entryPoints,
      service: name,
      middlewares: guard("default"),
      tls: tlsFor(route),
      priority: 10,
    };
    for (const rule of route.rules)
      routers[`${name}-rule-${rule.id}`] = {
        rule: `${hostRule(route.host)} && ${ruleMatcher(rule)}`,
        entryPoints,
        service: name,
        middlewares: guard(rule.id),
        tls: tlsFor(route),
        // Longer prefixes first; a rule with methods before the same prefix without.
        priority: 1000 + rule.prefix.length * 2 + (rule.methods.length ? 1 : 0),
      };
    routers[`${name}-callback`] = {
      rule: `${hostRule(route.host)} && Path(\`/_hsulab/auth/callback\`)`,
      entryPoints,
      service: "gateway-auth",
      middlewares: allow,
      tls: tlsFor(route),
      priority: 100000,
    };
  }
  return { http: { routers, services, middlewares, serversTransports: transports } };
}
