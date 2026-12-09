import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { acceptConfig, resolveMachineRoutes } from "../src/features/app-routes/gateway-agent.ts";
import {
  candidateProblem,
  canonicalJson,
  configIssues,
  directHost,
  legacyConfig,
  parseCidr,
  parseGatewayConfig,
  signConfig,
  type GatewayConfig,
  type GatewayRoute,
  type GatewayUpstream,
} from "../src/features/app-routes/gateway-config.ts";
import {
  routeUpstream,
  settle,
  withoutRefusedCandidates,
} from "../src/features/app-routes/config-compiler.ts";
import {
  renderTraefik,
  routingProjection,
  upstreamHops,
} from "../src/features/app-routes/gateway-routing.ts";
import {
  machineEventSchema,
  mergeInto,
  machineRouteChanges,
} from "../src/features/connect-bridge/machine-events.ts";
import type { MachineRouteEvent } from "../src/features/app-routes/machine-target.ts";

const machineId = "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10";
const route = (id: string, label: string, upstream: GatewayUpstream): GatewayRoute => ({
  id,
  host: `${label}.apps.hsulab.net`,
  ingress: "INTERNAL",
  enabled: true,
  upstream,
  sourceAllowlist: [],
  tokenHeader: null,
  access: { mode: "SIGN_IN", members: true, externals: false },
  rules: [],
});
const ids = {
  auto: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01",
  direct: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a02",
  tunnel: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a03",
  ip: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a04",
};
const machine = (
  mode: "auto" | "direct" | "tunnel",
  directCandidate?: string,
): GatewayUpstream => ({
  kind: "machine",
  machineId,
  service: "jupyter",
  mode,
  ...(directCandidate ? { directCandidate } : {}),
});
const config: GatewayConfig = {
  format: 2,
  version: 7,
  issuedAt: "2026-11-30T00:00:00.000Z",
  suffix: "apps.hsulab.net",
  networks: ["10.70.0.0/16"],
  allowAnyUpstream: false,
  routes: [
    route(ids.auto, "auto", machine("auto", "10.70.0.20:8888")),
    route(ids.direct, "direct", machine("direct", "10.70.0.20:8888")),
    route(ids.tunnel, "tunnel", machine("tunnel")),
    route(ids.ip, "ip", {
      kind: "address",
      scheme: "http",
      host: "10.70.0.5",
      port: 80,
      insecure: false,
    }),
  ],
};
const options = { authUrl: "http://agent:8082", certResolver: "le", relayUrl: "http://relay:8080" };
type Rendered = {
  http: {
    routers: Record<string, { middlewares: string[]; service: string }>;
    services: Record<string, Record<string, unknown>>;
    middlewares: Record<string, Record<string, unknown>>;
  };
};
const render = (projected: GatewayConfig, relayUrl: string | null = options.relayUrl) =>
  renderTraefik(routingProjection(projected), {
    ...options,
    relayUrl: relayUrl ?? undefined,
  }) as unknown as Rendered;

test("format 2 machine upstreams parse strictly; an older agent never gets them", () => {
  assert.deepEqual(parseGatewayConfig(JSON.parse(canonicalJson(config))), config);
  const withUpstream = (upstream: unknown) =>
    JSON.parse(canonicalJson({ ...config, routes: [{ ...config.routes[0], upstream }] }));
  for (const bad of [
    { ...machine("auto"), mode: "AUTO" },
    { ...machine("auto"), service: "Jupyter" },
    { ...machine("auto"), machineId: "gpu1" },
    { ...machine("auto"), relayUrl: "http://evil" },
    { ...machine("auto"), directCandidate: "x".repeat(61) },
  ])
    assert.throws(() => parseGatewayConfig(withUpstream(bad)), JSON.stringify(bad));
  assert.equal(legacyConfig(config), null, "format 1 cannot say machine upstreams");
});

test("direct candidates follow the address rules; targetProblem is unchanged for IPs", () => {
  const approved = [parseCidr("10.70.0.0/16")!];
  assert.equal(candidateProblem("10.70.0.20:8888", approved), null);
  assert.equal(candidateProblem("10.71.0.20:8888", approved), "network_not_approved");
  assert.equal(candidateProblem("127.0.0.1:8888", approved), "blocked_target");
  assert.equal(candidateProblem("10.43.0.9:80", approved), "blocked_target");
  assert.equal(candidateProblem("gpu1:8888", approved), "invalid_candidate");
  assert.equal(candidateProblem("10.70.0.20", approved), "invalid_candidate");
  assert.equal(directHost(machine("auto", "10.70.0.20:8888")), "10.70.0.20");
  assert.equal(directHost(machine("tunnel", "10.70.0.20:8888")), null);
  // A machine route's candidate never makes the route an issue; an address upstream still does.
  const bad = structuredClone(config);
  bad.routes[0]!.upstream = machine("auto", "127.0.0.1:1");
  bad.routes[3]!.upstream = {
    kind: "address",
    scheme: "http",
    host: "127.0.0.1",
    port: 80,
    insecure: false,
  };
  assert.deepEqual(
    configIssues(bad).routes.map((issue) => [issue.routeId, issue.code]),
    [[ids.ip, "blocked_target"]],
  );
});

test("Portal signs machine routes from their columns and leaves out a refused candidate", () => {
  const columns = {
    id: ids.auto,
    upstreamScheme: null,
    upstreamHost: null,
    upstreamPort: null,
    upstreamInsecure: false,
    machineId,
    machineService: "jupyter",
    machineMode: "AUTO" as const,
    machineDirectCandidate: "10.70.0.20:8888",
  };
  assert.deepEqual(routeUpstream(columns), machine("auto", "10.70.0.20:8888"));
  assert.deepEqual(
    routeUpstream({ ...columns, machineMode: "TUNNEL", machineDirectCandidate: null }),
    machine("tunnel"),
  );
  assert.throws(() => routeUpstream({ ...columns, machineId: null }), /no target/);
  const { format: _f, version: _v, issuedAt: _i, ...desired } = config;
  const moved = withoutRefusedCandidates({ ...desired, networks: ["10.80.0.0/16"] }, []);
  assert.deepEqual(moved.routes[0]!.upstream, machine("auto"));
  assert.deepEqual(moved.routes[1]!.upstream, machine("direct"));
  // settle() never refuses or skips a machine route for its candidate.
  const settled = settle({ ...desired, networks: ["10.80.0.0/16"] }, undefined, [ids.auto]);
  assert.deepEqual(
    settled.skipped.map((item) => item.routeId),
    [ids.ip],
  );
});

test("auto renders a failover service, tunnel the relay, direct the IP", () => {
  const { http } = render(config);
  const auto = `app-${ids.auto}`;
  assert.deepEqual(http.services[auto], {
    failover: { service: `${auto}-direct`, fallback: `${auto}-relay` },
  });
  assert.deepEqual(http.services[`${auto}-direct`], {
    loadBalancer: {
      servers: [{ url: "http://10.70.0.20:8888" }],
      passHostHeader: true,
      healthCheck: { path: "/", interval: "10s", timeout: "3s" },
    },
  });
  assert.deepEqual(http.services[`${auto}-relay`], {
    loadBalancer: { servers: [{ url: "http://relay:8080" }], passHostHeader: true },
  });
  const tunnel = `app-${ids.tunnel}`;
  assert.deepEqual(http.services[tunnel], {
    loadBalancer: { servers: [{ url: "http://relay:8080" }], passHostHeader: true },
  });
  const direct = `app-${ids.direct}`;
  assert.deepEqual(http.services[direct], {
    loadBalancer: { servers: [{ url: "http://10.70.0.20:8888" }], passHostHeader: true },
  });
  // The relay hop names the route after the access check, which strips a visitor's copy.
  for (const id of [ids.auto, ids.tunnel]) {
    const name = `app-${id}`;
    assert.deepEqual(http.routers[name]!.middlewares, [`${name}-check`, `${name}-route`]);
    assert.deepEqual(http.middlewares[`${name}-route`], {
      headers: { customRequestHeaders: { "X-HsuLab-Route": id } },
    });
    const check = http.middlewares[`${name}-check`]!.forwardAuth as {
      authResponseHeaders: string[];
    };
    assert.ok(check.authResponseHeaders.includes("X-HsuLab-Route"));
  }
  assert.deepEqual(http.routers[direct]!.middlewares, [`${direct}-check`], "no relay, no header");
  assert.deepEqual(upstreamHops(machine("auto")), { direct: null, relay: true });
  assert.deepEqual(upstreamHops(machine("direct")), { direct: null, relay: true });
  // Never a route without its relay, whatever the agent decided.
  const without = render(config, null).http;
  assert.equal(without.routers[auto], undefined);
  assert.equal(without.routers[tunnel], undefined);
  assert.ok(without.routers[direct]);
});

test("the relay URL is only an agent setting; without it tunnel and auto are quarantined", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privateDer = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
  const publicDer = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const body = canonicalJson(config);
  const signed = { version: config.version, body, signature: signConfig(body, privateDer) };
  const off = acceptConfig(signed, null, publicDer, undefined, true, false);
  assert.ok(!("refused" in off));
  assert.deepEqual(off.quarantined, [
    { routeId: ids.auto, code: "relay_not_configured" },
    { routeId: ids.tunnel, code: "relay_not_configured" },
  ]);
  assert.deepEqual(off.degraded, []);
  const on = acceptConfig(signed, null, publicDer, undefined, true, true);
  assert.ok(!("refused" in on));
  assert.deepEqual(on.quarantined, []);
  // The agent re-checks the candidate against its own blocks: tunnel only, still served.
  const blocked = acceptConfig(signed, null, publicDer, "10.70.0.20/32", true, true);
  assert.ok(!("refused" in blocked));
  assert.deepEqual(blocked.quarantined, []);
  assert.deepEqual(blocked.degraded, [
    { routeId: ids.auto, code: "direct_unavailable" },
    { routeId: ids.direct, code: "direct_unavailable" },
  ]);
  assert.deepEqual(blocked.config.routes[0]!.upstream, machine("auto"));
  const rendered = render(blocked.config).http;
  assert.deepEqual(rendered.services[`app-${ids.direct}`], {
    loadBalancer: { servers: [{ url: "http://relay:8080" }], passHostHeader: true },
  });
  // Blocked and no relay: the direct route has nowhere to go.
  const stuck = resolveMachineRoutes(config, [parseCidr("10.70.0.20/32")!], false);
  assert.deepEqual(
    stuck.quarantined.map((error) => error.routeId),
    [ids.auto, ids.direct, ids.tunnel],
  );
});

test("bursts of machine events merge per machine and apply once", async () => {
  const batch: MachineRouteEvent[] = [];
  mergeInto(batch, {
    type: "addresses_changed",
    services: [{ service: "a", directCandidate: "10.70.0.1:1" }],
  });
  mergeInto(batch, {
    type: "addresses_changed",
    services: [
      { service: "a", directCandidate: null },
      { service: "b", directCandidate: "10.70.0.2:2" },
    ],
  });
  assert.deepEqual(batch, [
    {
      type: "addresses_changed",
      services: [
        { service: "a", directCandidate: null },
        { service: "b", directCandidate: "10.70.0.2:2" },
      ],
    },
  ]);
  mergeInto(batch, { type: "service_removed", service: "b" });
  assert.equal(batch.length, 2);
  mergeInto(batch, { type: "machine_removed" });
  assert.deepEqual(batch, [{ type: "machine_removed" }]);

  const calls: [string, MachineRouteEvent[]][] = [];
  const changes = machineRouteChanges(
    {
      async applyMachineEvents(id, events) {
        calls.push([id, [...events]]);
        return { routes: events.length, configVersion: 1, generation: 1 };
      },
      async applyMachineServices(_id, version) {
        return version < 3 ? { ignored: "stale" } : { routes: 0, configVersion: 1, generation: 1 };
      },
    },
    20,
  );
  const other = "8d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d11";
  const services = [{ service: "jupyter", directCandidate: "10.70.0.20:8888" }];
  const results = await Promise.all([
    changes.apply({
      type: "machine.addresses_changed",
      machineId,
      services: [{ service: "jupyter", directCandidate: "10.70.0.21:8888" }],
    }),
    changes.apply({ type: "machine.addresses_changed", machineId, services }),
    changes.apply({ type: "service.removed", machineId, service: "a" }),
    changes.apply({ type: "service.removed", machineId, service: "b" }),
    changes.apply({ type: "machine.removed", machineId: other }),
  ]);
  assert.deepEqual(
    results,
    [3, 3, 3, 3, 1].map((routes) => ({ routes })),
  );
  // A service set is applied at once, never batched with the others.
  assert.deepEqual(
    await changes.apply({
      type: "machine.services_changed",
      machineId,
      policyVersion: 2,
      services: [],
    }),
    { ignored: "stale" },
  );
  assert.deepEqual(calls, [
    [
      machineId,
      [
        { type: "addresses_changed", services },
        { type: "service_removed", service: "a" },
        { type: "service_removed", service: "b" },
      ],
    ],
    [other, [{ type: "machine_removed" }]],
  ]);
});

test("machine.services_changed is strict: UUID, positive version, unique DNS-label names, at most 64", () => {
  const event = {
    type: "machine.services_changed",
    machineId,
    policyVersion: 4,
    services: [
      { name: "jupyter", publicRoute: true },
      { name: "ssh", publicRoute: false },
    ],
  };
  assert.ok(machineEventSchema.safeParse(event).success);
  assert.ok(machineEventSchema.safeParse({ ...event, services: [] }).success, "an empty set");
  const service = (index: number) => ({ name: `s${index}`, publicRoute: false });
  for (const bad of [
    { ...event, machineId: "gpu1" },
    { ...event, policyVersion: 0 },
    { ...event, policyVersion: 1.5 },
    { ...event, policyVersion: "4" },
    { ...event, extra: true },
    { ...event, services: [{ name: "Jupyter", publicRoute: true }] },
    { ...event, services: [{ name: "-x", publicRoute: true }] },
    { ...event, services: [{ name: "jupyter" }] },
    { ...event, services: [{ name: "jupyter", publicRoute: "yes" }] },
    { ...event, services: [{ name: "jupyter", publicRoute: true, port: 8888 }] },
    { ...event, services: [event.services[0], event.services[0]] },
    { ...event, services: Array.from({ length: 65 }, (_, index) => service(index)) },
  ])
    assert.equal(
      machineEventSchema.safeParse(bad).success,
      false,
      JSON.stringify(bad).slice(0, 80),
    );
  assert.ok(
    machineEventSchema.safeParse({
      ...event,
      services: Array.from({ length: 64 }, (_, index) => service(index)),
    }).success,
  );
});
