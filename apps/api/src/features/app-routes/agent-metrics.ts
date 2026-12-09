import { createServer } from "node:http";
import { metrics, processMetrics } from "../../lib/metrics.ts";
import type { AccessIndex } from "./gateway-access.ts";
import type { GatewayConfig } from "./gateway-config.ts";

/**
 * The gateway agent's metrics, on their own port (GATEWAY_METRICS_PORT) so no visitor path
 * reaches them: the access-check port and the maintenance port both answer requests Traefik
 * forwards from the internet.
 *
 * Traefik's own metrics carry the traffic (requests, latency, bytes per `app-<route id>@file`
 * service). These add what only the agent knows: why a request was let through or not, how
 * fresh its signed configuration and access state are, and which host each route id is
 * (`hsulab_gateway_route_info`, joined in Grafana to name Traefik's services).
 */

const checks = metrics.counter(
  "hsulab_gateway_auth_checks_total",
  "Access checks (Traefik forwardAuth) by route id and result.",
  ["route_id", "result"],
);
const checkDuration = metrics.histogram(
  "hsulab_gateway_auth_check_duration_seconds",
  "Time to answer one access check (memory lookups only).",
  [],
  [0.0005, 0.001, 0.005, 0.025, 0.1, 0.5],
);
const callbacks = metrics.counter(
  "hsulab_gateway_sign_in_callbacks_total",
  "Sign-in hand-overs from Portal to an app (session cookie set), by result.",
  ["result"],
);
for (const result of ["success", "refused", "error"]) callbacks.inc({ result }, 0);
/**
 * Access-check results by status: `allow` (2xx), `sign_in` (3xx: sent to sign in), `denied`
 * (401/403), `limited` (429), `unavailable` (503: maintenance page, route updating, ingress
 * not checked), `error` (other 5xx).
 */
export function checkResult(status: number): string {
  if (status < 300) return "allow";
  if (status < 400) return "sign_in";
  if (status === 401 || status === 403) return "denied";
  if (status === 429) return "limited";
  if (status === 503) return "unavailable";
  if (status >= 500) return "error";
  return "other";
}

/** Route ids are UUIDs from the signed configuration; anything else is one series. */
const routeLabel = (routeId: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(routeId)
    ? routeId
    : "unknown";

export function recordCheck(routeId: string, status: number, seconds: number): void {
  checks.inc({ route_id: routeLabel(routeId), result: checkResult(status) });
  checkDuration.observe(seconds);
}

export function recordCallback(result: "success" | "refused" | "error"): void {
  callbacks.inc({ result });
}

export type AgentView = {
  applied(): GatewayConfig | null;
  /** Newest version Traefik's file routes. */
  routedVersion(): number | null;
  access(): AccessIndex | null;
  routeErrors(): readonly { routeId: string; code: string }[];
  /** Portal reachable (no outage past the grace period). */
  portalReachable(): boolean;
  ingressOk(): boolean;
};

/** Gauges read from the agent's state at scrape time, and the metrics listener itself. */
export function serveAgentMetrics(view: AgentView, port: number, bind: string) {
  processMetrics(metrics, "hsulab_gateway_agent_process");
  const g = (name: string, help: string, labels: string[] = []) =>
    metrics.gauge(name, help, labels);
  g("hsulab_gateway_config_version", "Applied signed configuration version (0: none).").collect =
    () => [[undefined, view.applied()?.version ?? 0]];
  g("hsulab_gateway_routed_version", "Configuration version Traefik's file routes.").collect =
    () => [[undefined, view.routedVersion() ?? 0]];
  g(
    "hsulab_gateway_config_issued_timestamp_seconds",
    "When Portal signed the applied configuration (Unix time).",
  ).collect = () => {
    const issued = view.applied()?.issuedAt;
    return [[undefined, issued ? Date.parse(issued) / 1000 : 0]];
  };
  g("hsulab_gateway_access_generation", "Applied access-state generation.").collect = () => [
    [undefined, view.access()?.generation ?? 0],
  ];
  g(
    "hsulab_gateway_access_issued_timestamp_seconds",
    "When Portal signed the applied access state (Unix time); stale state denies sign-ins.",
  ).collect = () => [[undefined, (view.access()?.issuedAt ?? 0) / 1000]];
  g("hsulab_gateway_access_fresh", "1 while the access state is fresh enough to use.").collect =
    () => [[undefined, view.access()?.fresh(Date.now()) ? 1 : 0]];
  g("hsulab_gateway_app_sessions", "App sign-in sessions the agent holds in memory.").collect =
    () => [[undefined, view.access()?.sessions.size ?? 0]];
  g(
    "hsulab_gateway_portal_reachable",
    "1 unless Portal has been unreachable past the grace period.",
  ).collect = () => [[undefined, view.portalReachable() ? 1 : 0]];
  g(
    "hsulab_gateway_ingress_ok",
    "1 when the ingress pods' own addresses are known (else nothing new applies).",
  ).collect = () => [[undefined, view.ingressOk() ? 1 : 0]];
  g(
    "hsulab_gateway_route_errors",
    "Routes with a problem (quarantined, no direct path, not yet routed), by code.",
    ["code"],
  ).collect = () => {
    const counts = new Map<string, number>();
    for (const error of view.routeErrors())
      counts.set(error.code, (counts.get(error.code) ?? 0) + 1);
    return [...counts].map(([code, count]) => [{ code }, count]);
  };
  g(
    "hsulab_gateway_route_info",
    "One series per configured route: Traefik service name, host, ingress, upstream kind, enabled.",
    ["service", "route_id", "host", "ingress", "upstream", "enabled"],
  ).collect = () =>
    (view.applied()?.routes ?? []).map((route) => [
      {
        service: `app-${route.id}@file`,
        route_id: route.id,
        host: route.host,
        ingress: route.ingress.toLowerCase(),
        upstream: route.upstream.kind === "machine" ? `connect_${route.upstream.mode}` : "address",
        enabled: route.enabled ? "true" : "false",
      },
      1,
    ]);

  const server = createServer((request, response) => {
    if ((request.url ?? "/").split("?")[0] !== "/metrics") {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
      return;
    }
    response.writeHead(200, { "content-type": "text/plain; version=0.0.4; charset=utf-8" });
    response.end(metrics.render());
  });
  // Metrics are never worth stopping the gateway for: a taken port is logged and skipped.
  server.on("error", (error) =>
    process.stderr.write(`Gateway metrics listener failed: ${error.message}\n`),
  );
  server.listen(port, bind);
  return server;
}
