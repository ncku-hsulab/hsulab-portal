import { createHash } from "node:crypto";
import {
  canonicalJson,
  configSuffix,
  IDENTITY_HEADERS,
  type GatewayConfig,
  type GatewayRoute,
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
    routes: config.routes.filter((route) => !skip.has(route.id)).map(routingFields),
  };
}

/** Equal hashes render the same Traefik file. */
export const projectionHash = (projection: RoutingProjection) =>
  createHash("sha256").update(canonicalJson(projection)).digest("hex");

export type RenderOptions = {
  /** The gateway agent's access check/callback endpoint, local or a private Service. */
  authUrl: string;
  certResolver: string;
};

/** Reserved paths on every routed host, answered by the agent itself (sign-in callback). */
export const RESERVED_PREFIX = "/_hsulab/";

const hostRule = (host: string) => `Host(\`${host}\`)`;
function upstreamUrl(upstream: GatewayUpstream): string {
  switch (upstream.kind) {
    case "address": {
      const host = upstream.host.includes(":") ? `[${upstream.host}]` : upstream.host;
      return `${upstream.scheme}://${host}:${upstream.port}`;
    }
  }
}

/**
 * Traefik dynamic configuration (JSON is valid YAML for the file provider). Each route gets one
 * router through the agent's access check, which decides every path and method from memory (no
 * request reaches Portal), and one router for the reserved `/_hsulab/` paths. The check's answer
 * replaces the cookie, token and identity headers, so the app never sees gateway credentials.
 */
export function renderTraefik(projection: RoutingProjection, options: RenderOptions) {
  const tlsFor = (route: RoutingRoute) => ({
    certResolver: options.certResolver,
    domains: [{ main: `*.${configSuffix(projection, route.ingress)}` }],
  });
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
    services[name] = {
      loadBalancer: {
        servers: [{ url: upstreamUrl(route.upstream) }],
        passHostHeader: true,
        ...(route.upstream.scheme === "https" && route.upstream.insecure
          ? { serversTransport: "insecure" }
          : {}),
      },
    };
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
      middlewares: [...allow, `${name}-check`],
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
