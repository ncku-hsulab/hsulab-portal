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

/** Private address space; approved upstream networks must lie inside it (no open proxy). */
export const PRIVATE_SPACE = cidrs([
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "100.64.0.0/10",
  "fc00::/7",
]);

/**
 * Never a route target, whatever is approved: loopback, link-local and cloud metadata,
 * unspecified, multicast, and the cluster's own pod/service ranges (k3s defaults; add the
 * real ones with GATEWAY_BLOCKED_CIDRS).
 */
export const ALWAYS_BLOCKED = cidrs([
  "0.0.0.0/8",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "224.0.0.0/4",
  "240.0.0.0/4",
  "10.42.0.0/16",
  "10.43.0.0/16",
  "::/128",
  "::1/128",
  "fe80::/10",
  "ff00::/8",
]);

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
): TargetProblem | null {
  if (!ipBits(address)) return "not_ip";
  if ([...ALWAYS_BLOCKED, ...blocked].some((network) => cidrContains(network, address)))
    return "blocked_target";
  if (!approved.some((network) => cidrContains(network, address))) return "network_not_approved";
  return null;
}

/** An approved network must lie inside private address space (blocked targets stay blocked). */
export function networkProblem(network: Cidr): "not_private" | null {
  return PRIVATE_SPACE.some(
    (space) =>
      space.family === network.family &&
      space.prefix <= network.prefix &&
      cidrOverlaps(space, network),
  )
    ? null
    : "not_private";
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
  "protal",
  "sso",
  "www",
  "_hsulab",
]);

const routeSchema = z
  .object({
    id: z.uuid(),
    host: z.string().max(253),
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
  })
  .strict();

export const gatewayConfigSchema = z
  .object({
    format: z.literal(1),
    version: z.number().int().positive(),
    issuedAt: z.iso.datetime(),
    suffix: z.string().max(200),
    networks: z.array(z.string().max(49)).max(256),
    routes: z.array(routeSchema).max(500),
  })
  .strict();

export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;
export type GatewayRoute = z.infer<typeof routeSchema>;

/**
 * Every invariant the gateway relies on, checked on both sides: unique hosts directly under
 * the suffix, targets inside the signed approved networks and never blocked, valid client CIDRs.
 */
export function configProblems(config: GatewayConfig, blocked: readonly Cidr[] = []): string[] {
  const problems: string[] = [];
  const networks = config.networks.map(parseCidr);
  if (networks.some((network) => !network || networkProblem(network)))
    problems.push("networks: invalid or not private");
  const approved = networks.filter((network): network is Cidr => Boolean(network));
  const hosts = new Set<string>();
  for (const route of config.routes) {
    const label = route.host.endsWith(`.${config.suffix}`)
      ? route.host.slice(0, -config.suffix.length - 1)
      : "";
    if (!HOSTNAME_LABEL.test(label) || RESERVED_LABELS.has(label))
      problems.push(`${route.id}: host must be one label under ${config.suffix}`);
    if (hosts.has(route.host)) problems.push(`${route.id}: duplicate host`);
    hosts.add(route.host);
    const target = targetProblem(route.upstream.host, approved, blocked);
    if (target) problems.push(`${route.id}: ${target}`);
    if (route.sourceAllowlist.some((value) => !parseCidr(value)))
      problems.push(`${route.id}: invalid source allowlist`);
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
  /** Portal API reachable from the gateway (forward-auth and the SSO callback). */
  portalApiUrl: string;
  /** Shared with Portal; added here, never part of the signed configuration. */
  proxySecret: string;
  /** The agent's own "temporarily unavailable" responder for disabled routes. */
  maintenanceUrl: string;
  certResolver: string;
};

const hostRule = (host: string) => `Host(\`${host}\`)`;
const upstreamUrl = (route: GatewayRoute) => {
  const host = route.upstream.host.includes(":") ? `[${route.upstream.host}]` : route.upstream.host;
  return `${route.upstream.scheme}://${host}:${route.upstream.port}`;
};

/**
 * Traefik dynamic configuration (JSON is valid YAML for the file provider). Each route gets
 * its router, optional client allowlist, SSO through Portal's forward-auth (secret added for
 * the check and stripped before the app), and one wildcard certificate for the suffix.
 */
export function renderTraefik(config: GatewayConfig, options: RenderOptions) {
  const tls = { certResolver: options.certResolver, domains: [{ main: `*.${config.suffix}` }] };
  const routers: Record<string, unknown> = {};
  const services: Record<string, unknown> = {
    "portal-api": {
      loadBalancer: { servers: [{ url: options.portalApiUrl }], passHostHeader: true },
    },
    maintenance: { loadBalancer: { servers: [{ url: options.maintenanceUrl }] } },
  };
  const middlewares: Record<string, unknown> = {
    "sso-secret": {
      headers: {
        customRequestHeaders: {
          "X-HsuLab-Proxy-Secret": options.proxySecret,
          "X-Auth-Request-User": "",
        },
      },
    },
    sso: {
      forwardAuth: {
        address: `${options.portalApiUrl}/api/v1/forward-auth`,
        trustForwardHeader: true,
        authRequestHeaders: ["Cookie", "Accept", "X-HsuLab-Proxy-Secret"],
        authResponseHeaders: ["X-Auth-Request-User"],
        preserveLocationHeader: true,
        forwardBody: false,
        maxResponseBodySize: 16384,
      },
    },
    "sso-strip": { headers: { customRequestHeaders: { "X-HsuLab-Proxy-Secret": "" } } },
    // Public routes still never receive a user header a visitor could forge.
    "no-user-header": { headers: { customRequestHeaders: { "X-Auth-Request-User": "" } } },
  };
  const transports: Record<string, unknown> = {
    insecure: { insecureSkipVerify: true },
  };

  for (const route of config.routes) {
    const name = `app-${route.id}`;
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
        entryPoints: ["websecure"],
        service: "maintenance",
        middlewares: allow,
        tls,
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
    const sso = route.access !== "PUBLIC";
    routers[name] = {
      rule: hostRule(route.host),
      entryPoints: ["websecure"],
      service: name,
      middlewares: sso
        ? [...allow, "sso-secret", "sso", "sso-strip"]
        : [...allow, "no-user-header"],
      tls,
      priority: 1,
    };
    if (sso)
      routers[`${name}-callback`] = {
        rule: `${hostRule(route.host)} && Path(\`/_hsulab/auth/callback\`)`,
        entryPoints: ["websecure"],
        service: "portal-api",
        middlewares: allow,
        tls,
        priority: 100,
      };
  }
  return { http: { routers, services, middlewares, serversTransports: transports } };
}
