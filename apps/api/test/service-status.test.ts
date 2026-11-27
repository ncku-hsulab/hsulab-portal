import assert from "node:assert/strict";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Authenticated } from "../src/http/context.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";
import {
  buildOverview,
  clusterStatus,
  HISTORY_SLOTS,
  HISTORY_STEP_SECONDS,
  incidents,
  lastChange,
  queries,
  slots,
} from "../src/features/service-status/monitoring.ts";
import {
  parseMatrix,
  parseVector,
  prometheusClient,
  PrometheusUnavailable,
  type Prometheus,
  type Sample,
} from "../src/features/service-status/prometheus.ts";
import { registerServiceStatusRoutes, shortCache } from "../src/features/service-status/routes.ts";
import { probeTargets, toHttpSd } from "../src/features/service-status/targets.ts";

const token = "test-only-probe-token".padEnd(40, "x");
const routeA = "11111111-1111-4111-8111-111111111111";
const routeB = "22222222-2222-4222-8222-222222222222";
const routeGone = "33333333-3333-4333-8333-333333333333";

function config(extra: Record<string, string> = {}) {
  return readConfig({
    DATABASE_URL: "postgresql://localhost:5432/unused_test",
    PUBLIC_ORIGIN: "https://portal.hsulab.net",
    OTP_SECRET: "test-only".padEnd(32, "x"),
    ...extra,
  });
}

const gatewayRoute = (id: string, host: string, enabled: boolean, ingress: "WAN" | "INTERNAL") => ({
  id,
  host,
  ingress,
  enabled,
  upstream: { scheme: "http", host: "10.70.50.20", port: 8080, insecure: false },
  access: "SSO",
  sourceAllowlist: [],
  rules: [],
  tokenHeader: null,
});

function fakeDb(published = true): Db {
  const body = JSON.stringify({
    format: 1,
    version: 4,
    issuedAt: "2026-11-27T00:00:00.000Z",
    suffix: "apps.hsulab.net",
    internalSuffix: "int.hsulab.net",
    networks: [],
    allowAnyUpstream: true,
    routes: [
      gatewayRoute(routeA, "grafana.int.hsulab.net", true, "INTERNAL"),
      gatewayRoute(routeB, "paused.apps.hsulab.net", false, "WAN"),
      gatewayRoute(routeGone, "old.apps.hsulab.net", true, "WAN"),
    ],
  });
  const fake = {
    gatewayConfigVersion: {
      findFirst: async () => (published ? { version: 4, body, signature: "fixture" } : null),
    },
    appRoute: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        [{ id: routeA, application: { name: "Grafana", category: "基礎建設" } }].filter((row) =>
          where.id.in.includes(row.id),
        ),
    },
  };
  return fake as unknown as Db;
}

const sample = (labels: Record<string, string>, value: number | null): Sample => ({
  labels,
  value,
});
const emptyAnswers = () => ({
  up: [],
  uptimeDay: [],
  uptimeWeek: [],
  uptimeMonth: [],
  latency: [],
  latencyP95: [],
  certExpiry: [],
  cpu: [],
  memory: [],
  disk: [],
  restarts: [],
  notReady: [],
  history: [],
});

// ── Prometheus responses ────────────────────────────────────────────────────

test("Prometheus vectors and matrices are validated; non-finite values become null", () => {
  assert.deepEqual(
    parseVector({
      status: "success",
      data: {
        resultType: "vector",
        result: [
          { metric: { id: "portal" }, value: [1700000000, "1"] },
          { metric: { id: "nas" }, value: [1700000000, "NaN"] },
        ],
      },
    }),
    [sample({ id: "portal" }, 1), sample({ id: "nas" }, null)],
  );
  assert.deepEqual(
    parseMatrix({
      status: "success",
      data: {
        resultType: "matrix",
        result: [
          {
            metric: { id: "portal" },
            values: [
              [100, "0.5"],
              [200, "+Inf"],
            ],
          },
        ],
      },
    }),
    [
      {
        labels: { id: "portal" },
        points: [
          { time: 100, value: 0.5 },
          { time: 200, value: null },
        ],
      },
    ],
  );
  for (const body of [
    { status: "error", errorType: "bad_data", error: "parse error at char 3" },
    { status: "success", data: { resultType: "matrix", result: [] } },
    "not json",
  ])
    assert.throws(() => parseVector(body), PrometheusUnavailable);
});

test("the client posts form queries and never surfaces upstream error text", async () => {
  const calls: { url: string; body: string }[] = [];
  const ok = prometheusClient("http://prometheus.monitoring.svc:9090", {
    fetcher: async (url, init) => {
      calls.push({ url: String(url), body: String(init?.body) });
      return Response.json({ status: "success", data: { resultType: "vector", result: [] } });
    },
  });
  assert.deepEqual(await ok.query("up", 1700000000), []);
  assert.equal(calls[0]!.url, "http://prometheus.monitoring.svc:9090/api/v1/query");
  assert.match(calls[0]!.body, /query=up&time=1700000000/);

  const failing = prometheusClient("http://prometheus:9090/", {
    fetcher: async () =>
      new Response('{"status":"error","error":"secret internal detail"}', { status: 400 }),
  });
  await assert.rejects(failing.query("up", 1), (error: unknown) => {
    assert.ok(error instanceof PrometheusUnavailable);
    assert.doesNotMatch(String(error), /secret internal detail/);
    return true;
  });
  const unreachable = prometheusClient("http://prometheus:9090/", {
    fetcher: async () => {
      throw new TypeError("connect ECONNREFUSED 10.43.0.1:9090");
    },
  });
  await assert.rejects(unreachable.query("up", 1), PrometheusUnavailable);
});

// ── Aggregation ─────────────────────────────────────────────────────────────

test("history slots line up with the range end and leave unprobed slots empty", () => {
  const end = 1_000_000;
  const series = {
    labels: { id: "portal" },
    points: [
      { time: end - 2 * 100, value: 1 },
      { time: end, value: 0.98765 },
      { time: end - 10 * 100, value: 0.5 },
    ],
  };
  assert.deepEqual(slots(series, end, 100, 3), [1, null, 0.9877]);
  assert.deepEqual(slots(undefined, end, 100, 2), [null, null]);
});

test("incidents are consecutive failures, newest first, with ongoing ones open-ended", () => {
  const point = (minute: number, value: number | null) => ({ time: minute * 60, value });
  const series = {
    labels: { id: "portal" },
    points: [
      point(0, 1),
      point(5, 0),
      point(10, 0),
      point(15, 1),
      point(20, 1),
      point(45, 0),
      point(50, 1),
      point(55, 0),
    ],
  };
  const found = incidents(series, 300);
  assert.deepEqual(found, [
    { start: new Date(55 * 60_000).toISOString(), end: null, seconds: 300 },
    {
      start: new Date(45 * 60_000).toISOString(),
      end: new Date(50 * 60_000).toISOString(),
      seconds: 300,
    },
    {
      start: new Date(5 * 60_000).toISOString(),
      end: new Date(15 * 60_000).toISOString(),
      seconds: 600,
    },
  ]);
  assert.equal(lastChange(series), new Date(55 * 60_000).toISOString());
  assert.equal(lastChange({ labels: {}, points: [point(0, 1), point(5, 1)] }), null);

  const gap = incidents({ labels: {}, points: [point(0, 0), point(5, 0), point(30, 1)] }, 300);
  assert.equal(gap.length, 1);
  assert.equal(gap[0]!.end, new Date(5 * 60_000).toISOString(), "a data gap closes the incident");
});

test("cluster status groups node metrics by name and lists restarting and unready pods", () => {
  const node = { instance: "10.70.50.1:9100", nodename: "k8s-control-plane" };
  const status = clusterStatus({
    cpu: [sample(node, 0.123456)],
    memory: [sample(node, 0.5)],
    disk: [
      sample({ ...node, mountpoint: "/srv/hsulab-data" }, 0.42),
      sample({ ...node, mountpoint: "/" }, 0.61),
    ],
    restarts: [
      sample({ pod: "portal-abc" }, 2.0004),
      sample({ pod: "web-def" }, 0.2),
      sample({ pod: "web-ghi" }, 5),
    ],
    notReady: [sample({ pod: "web-xyz" }, 0)],
  });
  assert.deepEqual(status, {
    namespace: "hsulab-production",
    nodes: [
      {
        name: "k8s-control-plane",
        cpu: 0.1235,
        memory: 0.5,
        disks: [
          { mount: "/", used: 0.61 },
          { mount: "/srv/hsulab-data", used: 0.42 },
        ],
      },
    ],
    restarts: {
      total: 7,
      pods: [
        { name: "web-ghi", count: 5 },
        { name: "portal-abc", count: 2 },
      ],
    },
    notReady: ["web-xyz"],
  });
});

test("the overview joins every target with its metrics and marks missing data unknown", () => {
  const now = 1_800_000_000;
  const targets = [
    {
      id: "portal",
      name: "Portal",
      kind: "core" as const,
      category: null,
      url: "https://portal.hsulab.net/",
      ingress: null,
    },
    {
      id: "nas",
      name: "NAS",
      kind: "core" as const,
      category: null,
      url: "https://nas.hsulab.net/",
      ingress: null,
    },
  ];
  const overview = buildOverview(
    targets,
    {
      ...emptyAnswers(),
      up: [sample({ id: "portal" }, 1), sample({ id: "stale-removed" }, 0)],
      uptimeMonth: [sample({ id: "portal" }, 0.999123)],
      latency: [sample({ id: "portal" }, 0.0816)],
      latencyP95: [sample({ id: "portal" }, 0.2)],
      certExpiry: [sample({ id: "portal" }, now + 40 * 86_400)],
      history: [{ labels: { id: "portal" }, points: [{ time: now, value: 1 }] }],
    },
    now,
    now,
  );
  assert.equal(overview.services.length, 2, "targets decide the list, not leftover series");
  const [portal, nas] = overview.services;
  assert.equal(portal!.state, "up");
  assert.deepEqual(portal!.uptime, { day: null, week: null, month: 0.9991 });
  assert.equal(portal!.latencyMs, 82);
  assert.equal(portal!.latencyP95Ms, 200);
  assert.equal(portal!.certExpiresAt, new Date((now + 40 * 86_400) * 1000).toISOString());
  assert.equal(portal!.history.length, HISTORY_SLOTS);
  assert.equal(portal!.history.at(-1), 1);
  assert.equal(nas!.state, "unknown");
  assert.equal(nas!.certExpiresAt, null);
  assert.equal(overview.historyStepSeconds, HISTORY_STEP_SECONDS);
  assert.match(queries.up, /job="hsulab-probes"/);
});

// ── Targets ─────────────────────────────────────────────────────────────────

test("probe targets are core services plus enabled published routes, without secrets", async () => {
  const settings = config({
    MAIL_WORKER_URL: "https://hsulab-mail.example.workers.dev/send",
    MAIL_WORKER_TOKEN: "a".repeat(64),
  });
  const targets = await probeTargets(fakeDb(), settings);
  assert.deepEqual(
    targets.map((target) => [target.id, target.url]),
    [
      ["portal", "https://portal.hsulab.net/"],
      ["website", "https://hsulab.net/"],
      ["nas", "https://nas.hsulab.net/"],
      ["mail", "https://hsulab-mail.example.workers.dev/health"],
      [`route-${routeA}`, "https://grafana.int.hsulab.net/"],
      [`route-${routeGone}`, "https://old.apps.hsulab.net/"],
    ],
  );
  const sd = toHttpSd(targets);
  assert.deepEqual(sd[4], {
    targets: ["https://grafana.int.hsulab.net/"],
    labels: {
      id: `route-${routeA}`,
      name: "Grafana",
      kind: "route",
      category: "基礎建設",
      ingress: "internal",
    },
  });
  assert.deepEqual(sd[5]!.labels, {
    id: `route-${routeGone}`,
    name: "old.apps.hsulab.net",
    kind: "route",
    ingress: "wan",
  });
  const text = JSON.stringify(sd);
  for (const secret of ["10.70.50.20", "a".repeat(64), "/send", "SSO"])
    assert.ok(!text.includes(secret), `${secret} stays out of labels`);
  assert.deepEqual(
    (await probeTargets(fakeDb(false), config())).map((target) => target.id),
    ["portal", "website", "nas"],
  );
});

test("the short cache shares one answer and retries failures sooner", async () => {
  let time = 0;
  let loads = 0;
  const cache = shortCache<number>(() => time);
  const load = async () => ++loads;
  assert.equal(await cache("k", load), 1);
  time = 29_000;
  assert.equal(await cache("k", load), 1);
  time = 31_000;
  assert.equal(await cache("k", load), 2);
  const failing = cache("f", async () => {
    throw new Error("down");
  });
  await assert.rejects(failing);
  time += 11_000;
  assert.equal(await cache("f", load), 3);
});

// ── Routes ──────────────────────────────────────────────────────────────────

const admin = { roles: ["admin"] } as unknown as Authenticated;
const member = { roles: ["member"] } as unknown as Authenticated;

function harness({
  settings = config(),
  prometheus = null,
  who = admin,
}: {
  settings?: ReturnType<typeof config>;
  prometheus?: Prometheus | null;
  who?: Authenticated | null;
} = {}) {
  const app = new OpenAPIHono();
  registerServiceStatusRoutes(
    {
      app,
      config: settings,
      db: fakeDb(),
      origin: settings.PUBLIC_ORIGIN,
      authenticate: async (cookie) => (cookie ? who : null),
      clearSessionCookie() {},
      mailer: { async sendCode() {}, async sendNotice() {} },
    },
    prometheus,
  );
  const cookie = { cookie: `${sessionCookieName(settings.PUBLIC_ORIGIN)}=fixture` };
  return {
    sd: (bearer?: string) =>
      app.request("/api/v1/internal/probe-targets", {
        headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
      }),
    status: (path = "", signedIn = true) =>
      app.request(`/api/v1/admin/status/monitoring${path}`, { headers: signedIn ? cookie : {} }),
  };
}

const fakePrometheus = (fail = false): Prometheus & { calls: number } => {
  const client = {
    calls: 0,
    async query(promql: string) {
      client.calls++;
      if (fail) throw new PrometheusUnavailable();
      return promql === queries.up ? [sample({ id: "portal" }, 0)] : [];
    },
    async queryRange() {
      client.calls++;
      if (fail) throw new PrometheusUnavailable();
      return [];
    },
  };
  return client;
};

test("probe targets need the configured bearer token and are off without one", async () => {
  assert.equal((await harness().sd(token)).status, 404, "disabled without PROBE_SD_TOKEN");
  const on = harness({ settings: config({ PROBE_SD_TOKEN: token }) });
  assert.equal((await on.sd()).status, 401);
  assert.equal((await on.sd("wrong-token".padEnd(40, "y"))).status, 401);
  const response = await on.sd(token);
  assert.equal(response.status, 200);
  const body: unknown = await response.json();
  assert.ok(Array.isArray(body));
  assert.equal(body.length, 5);
});

test("monitoring status is for administrators only", async () => {
  const prometheus = fakePrometheus();
  assert.equal((await harness({ prometheus }).status("", false)).status, 403);
  assert.equal((await harness({ prometheus, who: member }).status()).status, 403);
  assert.equal((await harness({ prometheus, who: member }).status("/portal")).status, 403);
  assert.equal(prometheus.calls, 0, "nothing is queried before authorization");
});

test("monitoring says when Prometheus is not configured or unavailable", async () => {
  const off = harness();
  assert.deepEqual(await (await off.status()).json(), { configured: false });
  assert.equal((await off.status("/portal")).status, 404);

  const down = harness({ prometheus: fakePrometheus(true) });
  const response = await down.status();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "monitoring_unavailable" });
});

test("monitoring answers come from one cached read per 30 seconds", async () => {
  const prometheus = fakePrometheus();
  const { status } = harness({ prometheus });
  const first = await status();
  assert.equal(first.status, 200);
  const body = (await first.json()) as {
    configured: boolean;
    services: { id: string; state: string }[];
  };
  assert.equal(body.configured, true);
  assert.deepEqual(
    body.services.map((service) => [service.id, service.state]),
    [
      ["portal", "down"],
      ["website", "unknown"],
      ["nas", "unknown"],
      [`route-${routeA}`, "unknown"],
      [`route-${routeGone}`, "unknown"],
    ],
  );
  const calls = prometheus.calls;
  assert.equal((await status()).status, 200);
  assert.equal(prometheus.calls, calls, "second read is served from the cache");

  const detail = await status("/portal");
  assert.equal(detail.status, 200);
  const service = (await detail.json()) as { latencySeries: unknown[]; incidents: unknown[] };
  assert.equal(service.latencySeries.length, 97);
  assert.deepEqual(service.incidents, []);
  assert.equal((await status("/not-a-target")).status, 404);
  assert.equal((await status("/Bad%20Id")).status, 404);
});
