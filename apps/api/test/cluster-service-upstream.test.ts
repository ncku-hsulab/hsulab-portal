import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import test from "node:test";
import type { Db } from "../src/lib/db.ts";
import {
  createServiceResolver,
  upstreamAddresses,
  type ServiceLookup,
} from "../src/features/app-routes/cluster-dns.ts";
import {
  parseOverrides,
  planClusterDnsMigration,
} from "../src/features/app-routes/cluster-dns-migration.ts";
import { ConfigInvalidError, settle } from "../src/features/app-routes/config-compiler.ts";
import {
  acceptConfig,
  probeLocally,
  signedServiceResolutions,
} from "../src/features/app-routes/gateway-agent.ts";
import {
  canonicalJson,
  normalizeUpstreamHost,
  parseCidr,
  serviceName,
  signConfig,
  upstreamProblem,
  type Cidr,
  type GatewayConfig,
  type ServiceResolution,
} from "../src/features/app-routes/gateway-config.ts";
import {
  checkRouteInput,
  policyFromLegacy,
  targetColumns,
} from "../src/features/app-routes/store.ts";
import type { ProbeJob } from "../src/features/app-routes/probe-check.ts";

const GRAFANA = "kube-stack-prometheus-grafana.monitoring.svc.cluster.local";

/** A resolver over a fixed table; names not in it do not exist, `fail` names time out. */
function fakeResolver(
  table: Record<string, { cname?: string[]; a?: string[]; aaaa?: string[] }>,
  fail = new Set<string>(),
) {
  const calls: string[] = [];
  const absent = () => Object.assign(new Error("absent"), { code: "ENOTFOUND" });
  const pick =
    (kind: "cname" | "a" | "aaaa") =>
    async (name: string): Promise<string[]> => {
      calls.push(`${kind} ${name}`);
      if (fail.has(name)) throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
      const entry = table[name];
      if (!entry) throw absent();
      const records = entry[kind];
      if (!records) throw Object.assign(new Error("no data"), { code: "ENODATA" });
      return records;
    };
  const lookup: ServiceLookup = { cname: pick("cname"), a: pick("a"), aaaa: pick("aaaa") };
  return { resolver: createServiceResolver(lookup), calls };
}

const resolved = (entries: Record<string, ServiceResolution>) => new Map(Object.entries(entries));

test("only exact Service names are names, stored in full", () => {
  assert.deepEqual(serviceName("aldine.aldine.svc"), {
    name: "aldine.aldine.svc.cluster.local",
    namespace: "aldine",
  });
  assert.equal(
    serviceName("Aldine.Aldine.SVC.cluster.local")?.name,
    "aldine.aldine.svc.cluster.local",
  );
  assert.equal(
    serviceName("aldine.aldine.svc.cluster.local.")?.name,
    "aldine.aldine.svc.cluster.local",
  );
  for (const other of [
    "10.43.26.155",
    "aldine.svc",
    "a.b.c.svc",
    "aldine.aldine.svc.example.com",
    "aldine.aldine.svc.cluster.local.evil.test",
    "-bad.aldine.svc",
    "example.com",
    "aldine_x.aldine.svc",
  ])
    assert.equal(serviceName(other), null, other);
  assert.equal(
    normalizeUpstreamHost(" grafana.monitoring.svc "),
    "grafana.monitoring.svc.cluster.local",
  );
  assert.equal(normalizeUpstreamHost(" 10.0.0.5 "), "10.0.0.5");
  assert.equal(
    targetColumns({
      upstream: { scheme: "http", host: "aldine.aldine.svc", port: 3000, insecure: false },
    }).upstreamHost,
    "aldine.aldine.svc.cluster.local",
  );
});

test("a Service name passes only when every address is a Service address past the hard blocks", () => {
  const ok = resolved({ [GRAFANA]: { addresses: ["10.43.240.229"] } });
  assert.equal(upstreamProblem(GRAFANA, [], [], true, ok), null);
  assert.equal(
    upstreamProblem("kube-stack-prometheus-grafana.monitoring.svc", [], [], true, ok),
    null,
  );
  // Not resolved, or no such name: kept, not served.
  assert.equal(upstreamProblem(GRAFANA, [], [], true, new Map()), "service_not_found");
  assert.equal(
    upstreamProblem(GRAFANA, [], [], true, resolved({ [GRAFANA]: { problem: "missing" } })),
    "service_not_found",
  );
  // An ExternalName Service (CNAME) is never followed.
  assert.equal(
    upstreamProblem(GRAFANA, [], [], true, resolved({ [GRAFANA]: { problem: "alias" } })),
    "blocked_target",
  );
  // Anything outside the Service range, even one address of several.
  for (const addresses of [
    ["10.42.0.7"],
    ["192.168.50.141"],
    ["10.43.240.229", "8.8.8.8"],
    ["fd00::1"],
  ])
    assert.equal(
      upstreamProblem(GRAFANA, [], [], true, resolved({ [GRAFANA]: { addresses } })),
      "blocked_target",
      addresses.join(),
    );
  // The Kubernetes API's Service address and operator blocks still apply.
  assert.equal(
    upstreamProblem(GRAFANA, [], [], true, resolved({ [GRAFANA]: { addresses: ["10.43.0.1"] } })),
    "blocked_target",
  );
  const operator = [parseCidr("10.43.240.0/24")!];
  assert.equal(upstreamProblem(GRAFANA, [], operator, true, ok), "blocked_target");
  // System namespaces are never targets, whatever they resolve to.
  const dns = "kube-dns.kube-system.svc.cluster.local";
  assert.equal(
    upstreamProblem(dns, [], [], true, resolved({ [dns]: { addresses: ["10.43.0.10"] } })),
    "blocked_target",
  );
  // Without "any upstream", a Service address needs an approved network like any IP.
  const approved: Cidr[] = [parseCidr("10.43.240.0/24")!];
  assert.equal(upstreamProblem(GRAFANA, [], [], false, ok), "network_not_approved");
  assert.equal(upstreamProblem(GRAFANA, approved, [], false, ok), null);
  // Other host names stay refused.
  assert.equal(upstreamProblem("grafana.example.com", [], [], true, ok), "not_ip");
});

test("the resolver refuses CNAMEs, keeps the last answer through DNS failures, forgets removed names", async () => {
  const table: Parameters<typeof fakeResolver>[0] = {
    [GRAFANA]: { a: ["10.43.240.229"] },
    "outside.default.svc.cluster.local": { cname: ["example.com"], a: ["93.184.216.34"] },
  };
  const fail = new Set<string>();
  const { resolver } = fakeResolver(table, fail);
  const first = await resolver.resolve([
    GRAFANA,
    GRAFANA,
    "outside.default.svc.cluster.local",
    "gone.default.svc.cluster.local",
  ]);
  assert.deepEqual(Object.fromEntries(first), {
    [GRAFANA]: { addresses: ["10.43.240.229"] },
    "outside.default.svc.cluster.local": { problem: "alias" },
    "gone.default.svc.cluster.local": { problem: "missing" },
  });
  // DNS down: the last good answer stands; a name never seen is missing.
  fail.add(GRAFANA).add("new.default.svc.cluster.local");
  const during = await resolver.resolve([GRAFANA, "new.default.svc.cluster.local"]);
  assert.deepEqual(during.get(GRAFANA), { addresses: ["10.43.240.229"] });
  assert.deepEqual(during.get("new.default.svc.cluster.local"), { problem: "missing" });
  // Removed for real: "no such name" replaces the cached answer.
  fail.clear();
  delete table[GRAFANA];
  assert.deepEqual((await resolver.resolve([GRAFANA])).get(GRAFANA), { problem: "missing" });
  // IPs never reach DNS.
  const { resolver: quiet, calls } = fakeResolver({});
  const reaches = await upstreamAddresses(["10.0.0.5", null], quiet);
  assert.deepEqual(reaches("10.0.0.5"), ["10.0.0.5"]);
  assert.deepEqual(calls, []);
});

const gatewayRoute = (host: string): GatewayConfig["routes"][number] => ({
  id: randomUUID(),
  host: `${randomUUID().slice(0, 8)}.apps.hsulab.test`,
  ingress: "INTERNAL",
  enabled: true,
  upstream: { kind: "address", scheme: "http", host, port: 80, insecure: false },
  sourceAllowlist: [],
  tokenHeader: null,
  access: { mode: "SIGN_IN", members: true, externals: false },
  rules: [],
});
const desired = (routes: GatewayConfig["routes"]) => ({
  suffix: "apps.hsulab.test",
  networks: [],
  allowAnyUpstream: true,
  routes,
});

test("compile: an unresolved name is left out even when touched; a forbidden answer refuses", () => {
  const ip = gatewayRoute("10.71.0.5");
  const waiting = gatewayRoute("later.lab.svc.cluster.local");
  const settled = settle(desired([ip, waiting]), undefined, [waiting.id], new Map());
  assert.deepEqual(
    settled.config.routes.map((route) => route.id),
    [ip.id],
  );
  assert.deepEqual(settled.skipped, [{ routeId: waiting.id, code: "service_not_found" }]);
  const served = settle(
    desired([ip, waiting]),
    undefined,
    [waiting.id],
    resolved({ "later.lab.svc.cluster.local": { addresses: ["10.43.9.9"] } }),
  );
  assert.equal(served.config.routes.length, 2);
  // The signed route keeps the name (a recreated Service keeps working), not the address.
  assert.equal(
    served.config.routes[1]!.upstream.kind === "address" && served.config.routes[1]!.upstream.host,
    "later.lab.svc.cluster.local",
  );
  assert.throws(
    () =>
      settle(
        desired([waiting]),
        undefined,
        [waiting.id],
        resolved({ "later.lab.svc.cluster.local": { problem: "alias" } }),
      ),
    (error: unknown) => error instanceof ConfigInvalidError && error.problem === "blocked_target",
  );
});

test("saving: a Service name is checked by what it resolves to; an unresolved one is saved", async () => {
  const db = {
    upstreamNetwork: { findMany: async () => [] },
    role: { count: async () => 0 },
  } as unknown as Db;
  const input = {
    name: "Grafana",
    ingress: "INTERNAL" as const,
    hostnameLabel: "grafana",
    upstream: {
      scheme: "http" as const,
      host: "kube-stack-prometheus-grafana.monitoring.svc",
      port: 80,
      insecure: false,
    },
    machine: null,
    enabled: true,
    access: policyFromLegacy("PUBLIC"),
    accessRoles: [],
    directoryRoles: [],
    listed: false,
    category: "未分類",
    sourceAllowlist: [],
  };
  const options = (resolver: ReturnType<typeof fakeResolver>["resolver"]) => ({
    suffixes: { wan: "apps.hsulab.test", internal: "apps.hsulab.test" },
    portalHost: "portal.hsulab.test",
    blocked: undefined,
    allowAnyUpstream: true,
    resolver,
  });
  const good = fakeResolver({ [GRAFANA]: { a: ["10.43.240.229"] } }).resolver;
  assert.ok("sourceAllowlist" in (await checkRouteInput(db, input, options(good))));
  const missing = fakeResolver({}).resolver;
  assert.ok("sourceAllowlist" in (await checkRouteInput(db, input, options(missing))));
  const pod = fakeResolver({ [GRAFANA]: { a: ["10.42.1.2"] } }).resolver;
  assert.deepEqual(await checkRouteInput(db, input, options(pod)), { problem: "blocked_target" });
  const alias = fakeResolver({ [GRAFANA]: { cname: ["evil.example"], a: ["10.43.1.1"] } }).resolver;
  assert.deepEqual(await checkRouteInput(db, input, options(alias)), { problem: "blocked_target" });
});

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");

function signedWith(host: string) {
  const body = canonicalJson({
    format: 2,
    version: 5,
    issuedAt: "2026-12-04T00:00:00.000Z",
    ...desired([{ ...gatewayRoute(host), host: "grafana.apps.hsulab.test" }]),
  });
  return { version: 5, body, signature: signConfig(body, priv) };
}

test("the agent re-resolves on every check and quarantines a name that moves somewhere forbidden", async () => {
  const table: Parameters<typeof fakeResolver>[0] = { [GRAFANA]: { a: ["10.43.240.229"] } };
  const { resolver } = fakeResolver(table);
  const config = signedWith(GRAFANA);
  const check = async () =>
    acceptConfig(
      config,
      null,
      pub,
      undefined,
      false,
      false,
      await signedServiceResolutions(config, pub, resolver),
    );
  const first = await check();
  assert.ok("config" in first && first.quarantined.length === 0);
  table[GRAFANA] = { a: ["10.42.3.4"] };
  const moved = await check();
  assert.ok("config" in moved);
  assert.deepEqual(
    moved.quarantined.map((error) => error.code),
    ["blocked_target"],
  );
  delete table[GRAFANA];
  const gone = await check();
  assert.ok("config" in gone);
  assert.deepEqual(
    gone.quarantined.map((error) => error.code),
    ["service_not_found"],
  );
  // An unverified body is never resolved.
  const forged = {
    ...config,
    signature: signConfig(
      config.body,
      generateKeyPairSync("ed25519")
        .privateKey.export({ format: "der", type: "pkcs8" })
        .toString("base64"),
    ),
  };
  assert.equal((await signedServiceResolutions(forged, pub, resolver)).size, 0);
});

test("a probe of a Service name connects to the address it checked", async () => {
  const job: ProbeJob = {
    id: randomUUID(),
    seq: 1,
    scheme: "http",
    host: "kube-stack-prometheus-grafana.monitoring.svc",
    port: 80,
    insecure: false,
    path: "/",
    websocket: false,
  };
  const seen: string[] = [];
  const run = async (target: ProbeJob) => {
    seen.push(target.host);
    return {
      tcp: "ok" as const,
      http: null,
      tls: null,
      websocket: "not_tested" as const,
      latencyMs: 1,
    };
  };
  const good = fakeResolver({ [GRAFANA]: { a: ["10.43.240.229"] } }).resolver;
  assert.equal((await probeLocally(job, "", run, good)).tcp, "ok");
  assert.deepEqual(seen, ["10.43.240.229"]);
  const pod = fakeResolver({ [GRAFANA]: { a: ["10.42.0.9"] } }).resolver;
  assert.equal((await probeLocally(job, "", run, pod)).tcp, "error");
  assert.equal((await probeLocally(job, "", run, fakeResolver({}).resolver)).tcp, "error");
  assert.deepEqual(seen, ["10.43.240.229"]);
});

test("migration plan: ClusterIP routes map to the Service that resolves back to them", async () => {
  const { resolver } = fakeResolver({
    "aldine.aldine.svc.cluster.local": { a: ["10.43.26.155"] },
    [GRAFANA]: { a: ["10.43.240.229"] },
    "moved.lab.svc.cluster.local": { a: ["10.43.1.2"] },
  });
  const route = (hostnameLabel: string, upstreamHost: string) => ({
    id: randomUUID(),
    hostnameLabel,
    revision: 3,
    upstreamHost,
    upstreamPort: 80,
  });
  const routes = [
    route("aldine", "10.43.26.155"),
    route("grafana", "10.43.240.229"),
    route("kartsim", "192.168.50.141"),
    route("stale", "10.43.9.9"),
    route("moved", "10.43.7.7"),
  ];
  const ptr: Record<string, string[]> = {
    "10.43.26.155": ["aldine.aldine.svc.cluster.local"],
    "10.43.7.7": ["moved.lab.svc.cluster.local"],
  };
  const steps = await planClusterDnsMigration(routes, {
    resolver,
    overrides: parseOverrides([`10.43.240.229=kube-stack-prometheus-grafana.monitoring.svc`]),
    approved: [],
    blocked: [],
    allowAnyUpstream: true,
    reverse: async (address) => {
      if (!ptr[address]) throw Object.assign(new Error("none"), { code: "ENOTFOUND" });
      return ptr[address]!;
    },
  });
  assert.deepEqual(
    steps.map((step) => [
      step.route.hostnameLabel,
      "to" in step ? `${step.to} ${step.via}` : step.skipped,
    ]),
    [
      ["aldine", "aldine.aldine.svc.cluster.local reverse"],
      ["grafana", `${GRAFANA} map`],
      ["stale", "no Service name found"],
      ["moved", "moved.lab.svc.cluster.local does not resolve to 10.43.7.7"],
    ],
    "LAN routes are left alone",
  );
  assert.throws(() => parseOverrides(["192.168.1.5=a.b.svc"]));
  assert.throws(() => parseOverrides(["10.43.1.1=example.com"]));
});

test("a long Service name is accepted; past 253 characters it reads as 位址太長", async () => {
  const { upstreamSchema } = await import("../src/features/app-routes/contracts.ts");
  const { validationAnswer } = await import("../src/http/validation.ts");
  const base = { scheme: "http", port: 8080, insecure: false };
  const name = "portal-gateway-example.hsulab-production.svc.cluster.local";
  assert.ok(upstreamSchema.safeParse({ ...base, host: name }).success, `${name.length} chars`);
  const tooLong = upstreamSchema.safeParse({ ...base, host: `${"a".repeat(250)}.svc` });
  assert.equal(tooLong.success, false);
  assert.deepEqual(validationAnswer(tooLong.error!), {
    success: false,
    error: "host_too_long",
    fields: ["host"],
  });
  const other = upstreamSchema.safeParse({ ...base, host: "10.0.0.1", port: 0 });
  assert.equal(validationAnswer(other.error!).error, "invalid_input");
});
