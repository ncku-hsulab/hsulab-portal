import { createHash } from "node:crypto";
import {
  canonicalJson,
  configSuffix,
  IDENTITY_HEADERS,
  type GatewayConfig,
  type GatewayRoute,
  parseCandidate,
  type GatewayUpstream,
} from "./gateway-config.ts";

/**
 * The routing plane: the part of a configuration Traefik itself must know. Access policy
 * (enabled, modes, path rules, audiences) is applied by the agent's access check and never
 * appears here, so a policy edit leaves Traefik's file, and its reload, untouched.
 */

export type RoutingRoute = Pick<
  GatewayRoute,
  "id" | "host" | "ingress" | "upstream" | "sourceAllowlist" | "tokenHeader"
>;
export type RoutingProjection = {
  suffix: string;
  internalSuffix?: string;
  infraSuffix?: string;
  /** Member prefix names `<prefix>.<suffix>` whose wildcard DNS records exist (個人網址). */
  memberWildcards?: string[];
  routes: RoutingRoute[];
};

const routingFields = (route: RoutingRoute): RoutingRoute => ({
  id: route.id,
  host: route.host,
  ingress: route.ingress,
  upstream: route.upstream,
  sourceAllowlist: route.sourceAllowlist,
  tokenHeader: route.tokenHeader,
});

/**
 * One route's routing fields, hashed. Its Traefik router passes the hash to the access check,
 * which refuses a request routed by a router made for other routing than the policy it holds
 * (Traefik's file is written after the policy swaps, and a write can fail).
 */
export const routeRoutingHash = (route: RoutingRoute) =>
  createHash("sha256")
    .update(canonicalJson(routingFields(route)))
    .digest("hex")
    .slice(0, 32);

/** The routing fields of every route the agent serves (`skip`: quarantined routes). */
export function routingProjection(
  config: GatewayConfig,
  skip: ReadonlySet<string> = new Set(),
): RoutingProjection {
  return {
    suffix: config.suffix,
    ...(config.internalSuffix !== undefined ? { internalSuffix: config.internalSuffix } : {}),
    ...(config.infraSuffix !== undefined ? { infraSuffix: config.infraSuffix } : {}),
    ...(config.memberWildcards?.length ? { memberWildcards: config.memberWildcards } : {}),
    routes: config.routes.filter((route) => !skip.has(route.id)).map(routingFields),
  };
}

/** Equal hashes render the same Traefik file. */
export const projectionHash = (projection: RoutingProjection) =>
  createHash("sha256").update(canonicalJson(projection)).digest("hex");

export type RenderOptions = {
  /** The gateway agent's access check/callback endpoint, local or a private Service. */
  authUrl: string;
  /** The DNS-01 resolver: the suffix wildcards and names under `dnsCertDomains`. */
  certResolver: string;
  /**
   * The HTTP-01 resolver for every other custom domain (agent setting
   * `GATEWAY_HTTP_CERT_RESOLVER`, e.g. `letsencrypt-http`). Without it every certificate comes
   * from `certResolver`.
   */
  httpCertResolver?: string | undefined;
  /** Domains `certResolver` can prove by DNS (our Cloudflare zones, e.g. `hsulab.net`). */
  dnsCertDomains?: readonly string[] | undefined;
  /**
   * The HsuLab Connect relay's HTTP listener (agent setting `GATEWAY_RELAY_URL`). Never taken
   * from signed configuration, so the cluster-range block stays intact for address upstreams.
   */
  relayUrl?: string | undefined;
};

/** The header the relay reads to pick the route; the gateway sets it, a visitor's is removed. */
export const ROUTE_HEADER = "X-HsuLab-Route";

/**
 * How a route reaches its upstream: a direct URL, the relay, or both (direct first, relay when
 * the direct one fails its health check). Address upstreams are always direct. A machine
 * upstream uses its direct candidate unless the mode is `tunnel`; `direct` never uses the relay
 * and `auto` without a candidate is the relay alone.
 */
export function upstreamHops(upstream: GatewayUpstream): { direct: string | null; relay: boolean } {
  if (upstream.kind === "address") {
    const host = upstream.host.includes(":") ? `[${upstream.host}]` : upstream.host;
    return { direct: `${upstream.scheme}://${host}:${upstream.port}`, relay: false };
  }
  const candidate =
    upstream.mode !== "tunnel" && upstream.directCandidate
      ? parseCandidate(upstream.directCandidate)
      : null;
  const direct = candidate
    ? `http://${candidate.host.includes(":") ? `[${candidate.host}]` : candidate.host}:${candidate.port}`
    : null;
  if (upstream.mode === "direct") return { direct, relay: !direct };
  return { direct, relay: true };
}

/** How long the direct hop of an `auto` route may fail before the relay takes over. */
const DIRECT_HEALTH_CHECK = { path: "/", interval: "10s", timeout: "3s" } as const;

/** Reserved paths on every routed host, answered by the agent itself (sign-in callback). */
export const RESERVED_PREFIX = "/_hsulab/";

const hostRule = (host: string) => `Host(\`${host}\`)`;

/**
 * Traefik dynamic configuration (JSON is valid YAML for the file provider). Each route gets one
 * router through the agent's access check, which decides every path and method from memory (no
 * request reaches Portal), and one router for the reserved `/_hsulab/` paths. The check's answer
 * replaces the cookie, token and identity headers, so the app never sees gateway credentials.
 */
export function renderTraefik(projection: RoutingProjection, options: RenderOptions) {
  // A zone name shares its parent's wildcard (DNS-01): `<label>.<suffix>` the suffix's,
  // `<label>.<namespace>.<suffix>` its member's `*.<namespace>.<suffix>`, `<label>.<infraSuffix>`
  // the infrastructure one. A custom domain gets a certificate of its own: by DNS-01 when it is
  // in one of our zones, else by HTTP-01 (its DNS already points at the public address, whose
  // port 80 answers the challenge).
  const members = new Set(projection.memberWildcards ?? []);
  const tlsFor = (route: RoutingRoute) => {
    const suffix = configSuffix(projection, route.ingress);
    const parent = route.host.slice(route.host.indexOf(".") + 1);
    // A LAB name `<label>.<suffix>` and an INFRA name `<label>.<infraSuffix>` share the zone's
    // wildcard.
    if (
      (route.host.endsWith(`.${suffix}`) && parent === suffix) ||
      (route.ingress === "WAN" && projection.infraSuffix && parent === projection.infraSuffix)
    )
      return { certResolver: options.certResolver, domains: [{ main: `*.${parent}` }] };
    // A member name `<label>.<prefix>.<suffix>` (個人網址) shares its prefix's wildcard, once the
    // wildcard's DNS records exist (personal-prefix-dns.ts).
    if (route.host.endsWith(`.${suffix}`) && members.has(parent))
      return { certResolver: options.certResolver, domains: [{ main: `*.${parent}` }] };
    // A member name whose prefix has no DNS yet: a certificate for the host alone. WAN proves it
    // over HTTP-01 (port 80 answers); INTERNAL has no HTTP path, so DNS-01 proves it.
    if (route.host.endsWith(`.${suffix}`))
      return {
        certResolver:
          route.ingress === "WAN"
            ? (options.httpCertResolver ?? options.certResolver)
            : options.certResolver,
        domains: [{ main: route.host }],
      };
    const byDns =
      !options.httpCertResolver ||
      (options.dnsCertDomains ?? []).some(
        (domain) => route.host === domain || route.host.endsWith(`.${domain}`),
      );
    return {
      certResolver: byDns ? options.certResolver : options.httpCertResolver!,
      domains: [{ main: route.host }],
    };
  };
  const routers: Record<string, unknown> = {};
  const services: Record<string, unknown> = {
    "gateway-auth": { loadBalancer: { servers: [{ url: options.authUrl }], passHostHeader: true } },
  };
  const middlewares: Record<string, unknown> = {};
  const transports: Record<string, unknown> = { insecure: { insecureSkipVerify: true } };

  for (const route of projection.routes) {
    const name = `app-${route.id}`;
    const entryPoints = [route.ingress === "WAN" ? "apps-wan" : "websecure"];
    const allow: string[] = [];
    if (route.sourceAllowlist.length) {
      middlewares[`${name}-allow`] = { ipAllowList: { sourceRange: route.sourceAllowlist } };
      allow.push(`${name}-allow`);
    }
    const hops = upstreamHops(route.upstream);
    // The agent quarantines such a route first; never render a route without its relay.
    if (hops.relay && !options.relayUrl) continue;
    const direct = (url: string) => ({
      loadBalancer: {
        servers: [{ url }],
        passHostHeader: true,
        ...(route.upstream.kind === "address" &&
        route.upstream.scheme === "https" &&
        route.upstream.insecure
          ? { serversTransport: "insecure" }
          : {}),
      },
    });
    const relay = () => ({
      loadBalancer: { servers: [{ url: options.relayUrl! }], passHostHeader: true },
    });
    if (hops.direct && hops.relay) {
      services[name] = { failover: { service: `${name}-direct`, fallback: `${name}-relay` } };
      services[`${name}-direct`] = {
        loadBalancer: { ...direct(hops.direct).loadBalancer, healthCheck: DIRECT_HEALTH_CHECK },
      };
      services[`${name}-relay`] = relay();
    } else services[name] = hops.direct ? direct(hops.direct) : relay();
    // After the access check, which removes any copy a visitor sent (IDENTITY_HEADERS).
    const routeHeader: string[] = [];
    if (hops.relay) {
      middlewares[`${name}-route`] = {
        headers: { customRequestHeaders: { [ROUTE_HEADER]: route.id } },
      };
      routeHeader.push(`${name}-route`);
    }
    middlewares[`${name}-check`] = {
      forwardAuth: {
        address: `${options.authUrl}/check?route=${route.id}&r=${routeRoutingHash(route)}`,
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
    routers[name] = {
      rule: hostRule(route.host),
      entryPoints,
      service: name,
      middlewares: [...allow, `${name}-check`, ...routeHeader],
      tls: tlsFor(route),
      priority: 10,
    };
    routers[`${name}-hsulab`] = {
      rule: `${hostRule(route.host)} && PathPrefix(\`${RESERVED_PREFIX}\`)`,
      entryPoints,
      service: "gateway-auth",
      middlewares: allow,
      tls: tlsFor(route),
      priority: 100000,
    };
  }
  return { http: { routers, services, middlewares, serversTransports: transports } };
}
