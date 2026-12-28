import assert from "node:assert/strict";
import { unusedProtection } from "./fake-protection.ts";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import type { Authenticated } from "../src/http/context.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { sessionCookieName } from "../src/lib/security.ts";
import { backupQuery, readBackups } from "../src/features/service-status/backups.ts";
import {
  buildCluster,
  clusterQueries,
  clusterWorkloads,
  NODE_SLOTS,
  readCluster,
  NODE_STEP_SECONDS,
  volumeGroups,
  WORKLOAD_SLOTS,
  WORKLOAD_STEP_SECONDS,
} from "../src/features/service-status/cluster.ts";
import {
  buildIncidentLog,
  failureRuns,
  INCIDENT_LIMIT,
  incidentQuery,
} from "../src/features/service-status/incidents.ts";
import {
  buildDetail,
  buildOverview,
  HISTORY_SLOTS,
  HISTORY_STEP_SECONDS,
  lastChange,
  queries,
  RANGES,
  rangeSlots,
  serviceQuery,
  slots,
  TREND_SLOTS,
} from "../src/features/service-status/monitoring.ts";
import {
  type Series,
  parseMatrix,
  parseVector,
  prometheusClient,
  PrometheusUnavailable,
  type Prometheus,
  type Sample,
} from "../src/features/service-status/prometheus.ts";
import { registerServiceStatusRoutes } from "../src/features/service-status/routes.ts";
import { shortCache } from "../src/lib/short-cache.ts";
import { probeTargets, toHttpSd } from "../src/features/service-status/targets.ts";

const token = "test-only-probe-token".padEnd(40, "x");
const routeA = "11111111-1111-4111-8111-111111111111";
const routeB = "22222222-2222-4222-8222-222222222222";
const routeGone = "33333333-3333-4333-8333-333333333333";
const routeMember = "44444444-4444-4444-8444-444444444444";
const routeLab = "55555555-5555-4555-8555-555555555555";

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

const roles = (...keys: string[]) => ({
  displayName: "成員",
  roles: keys.map((key) => ({ role: { key } })),
});

function fakeDb(published = true, ownedApps = false): Db {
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
      ...(ownedApps
        ? [
            gatewayRoute(routeMember, "notes.apps.hsulab.net", true, "WAN"),
            gatewayRoute(routeLab, "wiki.apps.hsulab.net", true, "WAN"),
          ]
        : []),
    ],
  });
  const fake = {
    gatewayConfigVersion: {
      findFirst: async () => (published ? { version: 4, body, signature: "fixture" } : null),
    },
    appRoute: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        [
          { id: routeA, application: { name: "Grafana", category: "基礎建設", owner: null } },
          {
            id: routeMember,
            application: { name: "筆記", category: "未分類", owner: roles("member") },
          },
          {
            id: routeLab,
            application: { name: "Wiki", category: "工具", owner: roles("member", "admin") },
          },
        ].filter((row) => where.id.in.includes(row.id)),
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
  history: [],
  trend: [],
});
const at = (minute: number) => new Date(minute * 60_000).toISOString();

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

test("each period has a bounded step and slots that cover it exactly", () => {
  assert.deepEqual(
    Object.entries(RANGES).map(([range, { step }]) => [range, step, rangeSlots(range as "24h")]),
    [
      ["24h", 900, 96],
      ["7d", 7200, 84],
      ["30d", HISTORY_STEP_SECONDS, HISTORY_SLOTS],
    ],
  );
  for (const range of Object.keys(RANGES) as (keyof typeof RANGES)[])
    assert.ok(rangeSlots(range) <= 100, `${range} stays under 100 points`);
  const query = serviceQuery("portal", 7200, 7 * 86_400);
  // The headline is the server's own time: processing + transfer, not DNS or a new TLS connection.
  assert.match(
    query.p50,
    /quantile_over_time\(0\.5, \(sum without \(phase\) \(probe_http_duration_seconds\{job="hsulab-probes",id="portal",phase=~"processing\|transfer"\}\)\)\[7200s:1m\]\)/,
  );
  assert.match(query.p95, /quantile_over_time\(0\.95,/);
  assert.match(
    query.totalP50,
    /quantile_over_time\(0\.5, probe_duration_seconds\{job="hsulab-probes",id="portal"\}\[7200s\]\)/,
  );
  assert.match(
    query.phases,
    /max by \(phase\) \(avg_over_time\(probe_http_duration_seconds\{[^}]*\}\[604800s\]\)\)/,
  );
  assert.match(queries.latency, /phase=~"processing\|transfer"/);
  assert.match(queries.total, /probe_duration_seconds/);
  assert.ok(
    query.availability.includes("unless on(id)") && query.availability.includes("[7200s:1m]"),
  );
});

test("failing 5-minute points become incidents, newest first, ongoing ones open-ended", () => {
  // The query keeps failing points only; a run of adjacent points is one incident.
  const failing = (minutes: number[]): Series => ({
    labels: { id: "portal" },
    points: minutes.map((minute) => ({ time: minute * 60, value: 0 })),
  });
  const end = 60 * 60;
  assert.deepEqual(failureRuns(failing([5, 10, 30, 55, 60]), 300, end), [
    { start: at(50), end: null, seconds: 600 },
    { start: at(25), end: at(30), seconds: 300 },
    { start: at(0), end: at(10), seconds: 600 },
  ]);
  assert.deepEqual(failureRuns(failing([]), 300, end), []);
  assert.deepEqual(failureRuns(undefined, 300, end), []);
  // Successful or unknown points (if a query ever returns them) never start an incident.
  assert.deepEqual(
    failureRuns(
      {
        labels: {},
        points: [
          { time: 300, value: 1 },
          { time: 600, value: null },
        ],
      },
      300,
      end,
    ),
    [],
  );
  assert.ok(
    incidentQuery.includes('ingress="wan"') &&
      incidentQuery.includes(">= bool 3") &&
      incidentQuery.includes("[300s:1m]"),
  );
});

test("the incident log names current services only, newest first, and is capped", () => {
  const end = 100 * 60;
  const targets = [
    { id: "portal", name: "Portal" },
    { id: "nas", name: "NAS" },
  ];
  const log = buildIncidentLog(
    targets,
    [
      { labels: { id: "portal" }, points: [{ time: 20 * 60, value: 0 }] },
      {
        labels: { id: "nas" },
        points: [
          { time: 50 * 60, value: 0 },
          { time: 100 * 60, value: 0 },
        ],
      },
      { labels: { id: "route-removed" }, points: [{ time: 70 * 60, value: 0 }] },
    ],
    end,
  );
  assert.deepEqual(log.incidents, [
    { start: at(95), end: null, seconds: 300, serviceId: "nas", serviceName: "NAS" },
    { start: at(45), end: at(50), seconds: 300, serviceId: "nas", serviceName: "NAS" },
    { start: at(15), end: at(20), seconds: 300, serviceId: "portal", serviceName: "Portal" },
  ]);
  assert.equal(log.truncated, false);
  assert.equal(log.stepSeconds, 300);
  assert.equal(log.since, new Date((end - 30 * 86_400) * 1000).toISOString());

  const flapping: Series = {
    labels: { id: "portal" },
    points: Array.from({ length: INCIDENT_LIMIT + 5 }, (_, index) => ({
      time: (index * 3 + 1) * 300,
      value: 0,
    })),
  };
  const capped = buildIncidentLog(targets, [flapping], 10_000 * 300);
  assert.equal(capped.incidents.length, INCIDENT_LIMIT);
  assert.equal(capped.truncated, true);
});

test("the current state began at the ongoing incident or the last recovery", () => {
  const ongoing = { start: at(50), end: null, seconds: 600 };
  const past = { start: at(10), end: at(20), seconds: 900 };
  assert.equal(lastChange("down", [ongoing, past]), at(50));
  assert.equal(lastChange("up", [past]), at(20));
  assert.equal(lastChange("up", []), null);
  assert.equal(lastChange("down", [past]), null, "down without a recorded start");
  assert.equal(lastChange("unknown", [ongoing]), null);
});

test("cluster nodes carry 24-hour curves with the newest value, joined by node name", () => {
  const end = 1_800_000_000;
  const node = { instance: "10.70.50.1:9100", nodename: "k8s-control-plane" };
  const curve = (labels: Record<string, string>, values: (number | null)[], step: number) => ({
    labels,
    points: values.map((value, index) => ({
      time: end - (values.length - 1 - index) * step,
      value,
    })),
  });
  const nodeCurve = (labels: Record<string, string>, values: (number | null)[]) =>
    curve(labels, values, NODE_STEP_SECONDS);
  const cluster = buildCluster(
    {
      cpu: [nodeCurve(node, [0.2, 0.123456])],
      memory: [nodeCurve(node, [0.5, 0.6, null])],
      disk: [
        nodeCurve({ ...node, mountpoint: "/srv/hsulab-data" }, [0.04]),
        nodeCurve({ ...node, mountpoint: "/" }, [0.65]),
      ],
      receive: [nodeCurve(node, [5649.87])],
      transmit: [],
      workloadCpu: [],
      workloadMemory: [],
    },
    {
      memoryTotal: [sample(node, 8e9)],
      diskSize: [sample({ ...node, mountpoint: "/" }, 1e11)],
      volumeCapacity: [],
      volumeAvailable: [],
      restarts: [sample({ pod: "portal-abc" }, 2.0004), sample({ pod: "web-def" }, 0.2)],
      notReady: [sample({ pod: "web-xyz" }, 0)],
    },
    end,
  );
  const [only] = cluster.nodes;
  assert.equal(cluster.nodes.length, 1);
  assert.equal(only!.name, "k8s-control-plane");
  assert.equal(only!.cpu.series.length, NODE_SLOTS);
  assert.equal(only!.cpu.now, 0.1235);
  assert.equal(only!.memory.now, 0.6, "the newest known value, not a trailing gap");
  assert.equal(only!.memory.totalBytes, 8e9);
  assert.deepEqual(
    only!.disks.map((disk) => [disk.mount, disk.now, disk.sizeBytes]),
    [
      ["/", 0.65, 1e11],
      ["/srv/hsulab-data", 0.04, null],
    ],
  );
  assert.equal(only!.network.receive.now, 5650);
  assert.equal(only!.network.transmit.now, null);
  assert.deepEqual(cluster.pods, {
    namespace: "hsulab-production",
    restarts: { total: 2, pods: [{ name: "portal-abc", count: 2 }] },
    notReady: ["web-xyz"],
  });
  assert.equal(cluster.nodeStepSeconds, NODE_STEP_SECONDS);
  assert.match(clusterQueries.range.receive, /device=~"\(en\|eth\|wl\)\.\+"/);
});

test("workloads are Deployments and StatefulSets, lab namespace first, heaviest first", () => {
  const end = 1_800_000_000;
  const series = (labels: Record<string, string>, value: number) => ({
    labels,
    points: [{ time: end, value }],
  });
  const labels = (namespace: string, workload: string, type: string) => ({
    namespace,
    workload,
    workload_type: type,
  });
  const workloads = clusterWorkloads(
    {
      workloadCpu: [
        series(labels("hsulab-production", "portal", "deployment"), 0.0192702),
        series(labels("monitoring", "prometheus", "statefulset"), 0.0246),
      ],
      workloadMemory: [
        series(labels("hsulab-production", "portal", "deployment"), 412_835_840.4),
        series(labels("hsulab-production", "web-postgres", "statefulset"), 48_918_528),
        series(labels("monitoring", "prometheus", "statefulset"), 912_203_776),
        series(labels("monitoring", "node-exporter", "daemonset"), 1),
      ],
    },
    end,
  );
  assert.deepEqual(
    workloads.map((workload) => [
      workload.namespace,
      workload.name,
      workload.kind,
      workload.cpu.now,
      workload.memory.now,
    ]),
    [
      ["hsulab-production", "portal", "deployment", 0.0193, 412_835_840],
      ["hsulab-production", "web-postgres", "statefulset", null, 48_918_528],
      ["monitoring", "prometheus", "statefulset", 0.0246, 912_203_776],
    ],
  );
  assert.equal(workloads[0]!.memory.series.length, WORKLOAD_SLOTS);
  assert.match(clusterQueries.range.workloadCpu, /\[1800s\]/);
  assert.equal(WORKLOAD_STEP_SECONDS, 1800);
  assert.match(clusterQueries.range.workloadMemory, /container!=""/, "pod-level cgroups excluded");
  assert.match(clusterQueries.instant.volumeAvailable, /job="kubelet"/, "no apiserver duplicates");
});

test("the cluster read asks each query once, four at a time, over 24 hours", async () => {
  let inFlight = 0;
  let peak = 0;
  const ranges: { promql: string; start: number; end: number; step: number }[] = [];
  const instants: string[] = [];
  const track = async <T>(value: T) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inFlight--;
    return value;
  };
  const now = 1_800_000_030;
  const cluster = await readCluster(
    {
      query: (promql) => (instants.push(promql), track([])),
      queryRange: (promql, start, end, step) => (
        ranges.push({ promql, start, end, step }),
        track([])
      ),
    },
    now,
  );
  assert.equal(peak, 4);
  assert.equal(ranges.length, Object.keys(clusterQueries.range).length);
  assert.equal(instants.length, Object.keys(clusterQueries.instant).length);
  for (const { start, end, step } of ranges) {
    assert.equal(end, 1_800_000_000, "aligned to the minute");
    assert.equal(end - start + step, 86_400, "the slots cover exactly 24 hours");
  }
  assert.equal(cluster.checkedAt, new Date(1_800_000_000_000).toISOString());
  assert.deepEqual(cluster.volumes, []);
});

test("volumes on one filesystem are grouped, fullest first", () => {
  const claim = (namespace: string, name: string, value: number) =>
    sample({ namespace, persistentvolumeclaim: name }, value);
  const groups = volumeGroups(
    [
      claim("hsulab-production", "web-postgres", 269e9),
      claim("hsulab-production", "portal-postgres", 269e9),
      claim("monitoring", "prometheus-db", 103e9),
      claim("monitoring", "orphan", 5e9),
    ],
    [
      claim("hsulab-production", "web-postgres", 257e9),
      claim("hsulab-production", "portal-postgres", 257e9),
      claim("monitoring", "prometheus-db", 35e9),
    ],
  );
  assert.deepEqual(groups, [
    {
      claims: [{ namespace: "monitoring", name: "prometheus-db" }],
      capacityBytes: 103e9,
      availableBytes: 35e9,
    },
    {
      claims: [
        { namespace: "hsulab-production", name: "portal-postgres" },
        { namespace: "hsulab-production", name: "web-postgres" },
      ],
      capacityBytes: 269e9,
      availableBytes: 257e9,
    },
  ]);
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
      section: "category" as const,
      owner: null,
    },
    {
      id: "nas",
      name: "NAS",
      kind: "core" as const,
      category: null,
      url: "https://nas.hsulab.net/",
      ingress: null,
      section: "category" as const,
      owner: null,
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
      total: [sample({ id: "portal" }, 0.31)],
      certExpiry: [sample({ id: "portal" }, now + 40 * 86_400)],
      history: [{ labels: { id: "portal" }, points: [{ time: now, value: 1 }] }],
      trend: [
        {
          labels: { id: "portal" },
          points: [
            { time: now - 1800, value: 0.0904 },
            { time: now, value: 0.0816 },
          ],
        },
      ],
    },
    now,
  );
  assert.equal(overview.services.length, 2, "targets decide the list, not leftover series");
  const [portal, nas] = overview.services;
  assert.equal(portal!.state, "up");
  assert.deepEqual(portal!.uptime, { day: null, week: null, month: 0.9991 });
  assert.equal(portal!.latencyMs, 82);
  assert.equal(portal!.latencyP95Ms, 200);
  assert.equal(portal!.totalMs, 310);
  assert.equal(nas!.totalMs, null);
  assert.equal(portal!.certExpiresAt, new Date((now + 40 * 86_400) * 1000).toISOString());
  assert.equal(portal!.history.length, HISTORY_SLOTS);
  assert.equal(portal!.history.at(-1), 1);
  assert.equal(portal!.latencyTrend.length, TREND_SLOTS);
  assert.deepEqual(portal!.latencyTrend.slice(-3), [null, 90, 82]);
  assert.deepEqual(
    nas!.latencyTrend,
    Array.from({ length: TREND_SLOTS }, () => null),
  );
  assert.equal(nas!.state, "unknown");
  assert.equal(nas!.certExpiresAt, null);
  assert.equal(overview.historyStepSeconds, HISTORY_STEP_SECONDS);
  assert.match(queries.up, /job="hsulab-probes"/);

  const detail = buildDetail(
    portal!,
    "7d",
    {
      p50: [{ labels: { id: "portal" }, points: [{ time: now, value: 0.05 }] }],
      p95: [{ labels: { id: "portal" }, points: [{ time: now - 7200, value: 0.3 }] }],
      totalP50: [{ labels: { id: "portal" }, points: [{ time: now, value: 0.25 }] }],
      totalP95: [],
      availability: [{ labels: { id: "portal" }, points: [{ time: now, value: 1.2 }] }],
      phases: [
        sample({ phase: "resolve" }, 0.08),
        sample({ phase: "connect" }, 0.004),
        sample({ phase: "tls" }, 0.03),
        sample({ phase: "processing" }, 0.012),
        sample({ phase: "transfer" }, 0.0004),
      ],
    },
    {
      stepSeconds: 300,
      incidents: [
        { serviceId: "nas", serviceName: "NAS", start: at(40), end: null, seconds: 60 },
        { serviceId: "portal", serviceName: "Portal", start: at(10), end: at(20), seconds: 900 },
      ],
    },
    now,
  );
  assert.equal(detail.stepSeconds, 7200);
  assert.equal(detail.latency.p50.length, 84);
  assert.equal(detail.latency.p50.at(-1), 50);
  assert.equal(detail.latency.p95.at(-2), 300);
  assert.equal(detail.total.p50.at(-1), 250);
  assert.equal(detail.total.p95.at(-1), null);
  assert.deepEqual(detail.phasesMs, {
    resolve: 80,
    connect: 4,
    tls: 30,
    processing: 12,
    transfer: 0,
  });
  assert.equal(detail.availability.at(-1), 1, "clamped");
  assert.deepEqual(detail.incidents, [{ start: at(10), end: at(20), seconds: 900 }]);
  assert.equal(detail.lastChangeAt, at(20));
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

test("服務狀態 lists by category, then 成員的應用, then 未分類 (the rule every app list uses)", async () => {
  const targets = await probeTargets(fakeDb(true, true), config());
  assert.deepEqual(Object.fromEntries(targets.map((target) => [target.id, target.section])), {
    portal: "category",
    website: "category",
    nas: "category",
    [`route-${routeA}`]: "category",
    // Gone from the catalog and run by no member: 未分類.
    [`route-${routeGone}`]: "uncategorized",
    // A member's app with a public category stays in that category.
    [`route-${routeLab}`]: "category",
    // A member's app without a category: 成員的應用.
    [`route-${routeMember}`]: "member",
  });
  assert.equal(targets.find((target) => target.id === `route-${routeMember}`)?.owner, "成員");
  // The section is for the page; Prometheus labels stay as they were.
  for (const group of toHttpSd(targets)) assert.ok(!("section" in group.labels));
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
const noRole = { roles: [] } as unknown as Authenticated;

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
      authenticateRequest: async (c) => (c.req.header("cookie") ? who : null),
      clearSessionCookie() {},
      protection: unusedProtection,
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
      app.request(`/api/v1/status/monitoring${path}`, { headers: signedIn ? cookie : {} }),
    backups: (signedIn = true) =>
      app.request("/api/v1/admin/status/backups", { headers: signedIn ? cookie : {} }),
    get: (path: string, signedIn = true) =>
      app.request(path === "/cluster" ? "/api/v1/admin/status/cluster" : `/api/v1/status${path}`, {
        headers: signedIn ? cookie : {},
      }),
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
    async queryRange(promql: string, _start: number, end: number) {
      client.calls++;
      if (fail) throw new PrometheusUnavailable();
      // Portal has been failing for the last two evaluations.
      return promql === incidentQuery
        ? [
            {
              labels: { id: "portal" },
              points: [
                { time: end - 300, value: 0 },
                { time: end, value: 0 },
              ],
            },
          ]
        : [];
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

test("service status is for active members and administrators; the cluster for administrators", async () => {
  const prometheus = fakePrometheus();
  for (const who of [null, noRole]) {
    const signedIn = who !== null;
    const reader = harness({ prometheus, who });
    assert.equal((await reader.status("", signedIn)).status, 403);
    assert.equal((await reader.status("/portal", signedIn)).status, 403);
    assert.equal((await reader.get("/incidents", signedIn)).status, 403);
    assert.equal((await reader.get("/cluster", signedIn)).status, 403);
  }
  assert.equal((await harness({ prometheus, who: member }).get("/cluster")).status, 403);
  assert.equal(prometheus.calls, 0, "nothing is queried before authorization");
});

test("members see friendly names and public addresses only; administrators every detail", async () => {
  const prometheus = fakePrometheus();
  const asMember = harness({ prometheus, who: member });
  const response = await asMember.status();
  assert.equal(response.status, 200);
  const body = (await response.json()) as {
    services: { id: string; name: string; url: string | null }[];
  };
  assert.deepEqual(
    body.services.map((service) => [service.id, service.name, service.url]),
    [
      ["portal", "Portal", "https://portal.hsulab.net/"],
      ["website", "實驗室網站", "https://hsulab.net/"],
      ["nas", "NAS", null],
      [`route-${routeA}`, "Grafana", null],
      [`route-${routeGone}`, "未命名服務", "https://old.apps.hsulab.net/"],
    ],
  );
  const text = JSON.stringify(body);
  assert.ok(!text.includes("grafana.int.hsulab.net"), "internal route host stays hidden");

  const detail = (await (await asMember.status(`/route-${routeA}`)).json()) as { url: unknown };
  assert.equal(detail.url, null);
  const log = (await (await asMember.get("/incidents")).json()) as { incidents: unknown[] };
  assert.ok(Array.isArray(log.incidents));

  const asAdmin = (await (await harness({ prometheus }).status()).json()) as {
    services: { id: string; name: string; url: string | null }[];
  };
  const internal = asAdmin.services.find((service) => service.id === `route-${routeA}`);
  assert.equal(internal?.url, "https://grafana.int.hsulab.net/");
  const gone = asAdmin.services.find((service) => service.id === `route-${routeGone}`);
  assert.equal(gone?.name, "old.apps.hsulab.net");
});

test("monitoring says when Prometheus is not configured or unavailable", async () => {
  const off = harness();
  assert.deepEqual(await (await off.status()).json(), { configured: false });
  assert.equal((await off.status("/portal")).status, 404);
  assert.equal((await off.get("/cluster")).status, 404);
  assert.equal((await off.get("/incidents")).status, 404);

  const down = harness({ prometheus: fakePrometheus(true) });
  const response = await down.status();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "monitoring_unavailable" });
  for (const path of ["/cluster", "/incidents"]) {
    const failed = await down.get(path);
    assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { error: "monitoring_unavailable" });
  }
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
  const service = (await detail.json()) as {
    range: string;
    latency: { p50: unknown[] };
    availability: unknown[];
    incidents: { start: string; end: string | null }[];
    lastChangeAt: string | null;
  };
  assert.equal(service.range, "24h");
  assert.equal(service.latency.p50.length, 96);
  assert.equal(service.incidents.length, 1);
  assert.equal(service.incidents[0]!.end, null, "still failing at the last evaluation");
  assert.equal(service.lastChangeAt, service.incidents[0]!.start, "down since the outage began");
  const month = (await (await status("/portal?range=30d")).json()) as { availability: unknown[] };
  assert.equal(month.availability.length, 90);
  assert.equal((await status("/portal?range=1y")).status, 400);

  const before = prometheus.calls;
  const log = (await (await harness({ prometheus }).get("/incidents")).json()) as {
    incidents: { serviceId: string; serviceName: string }[];
  };
  assert.deepEqual(
    log.incidents.map((incident) => [incident.serviceId, incident.serviceName]),
    [["portal", "Portal"]],
  );
  assert.ok(prometheus.calls > before);

  const cluster = await harness({ prometheus }).get("/cluster");
  assert.equal(cluster.status, 200);
  const nodes = (await cluster.json()) as { nodes: unknown[]; workloads: unknown[] };
  assert.deepEqual([nodes.nodes, nodes.workloads], [[], []]);
  assert.equal((await status("/not-a-target")).status, 404);
  assert.equal((await status("/Bad%20Id")).status, 404);
});

test("backup age comes from the backup CronJobs' last success, for administrators only", async () => {
  const seen: string[] = [];
  const prometheus: Prometheus = {
    async query(promql) {
      seen.push(promql);
      return [
        sample({ cronjob: "hsulab-backup-hourly" }, 1_800_000_000),
        sample({ cronjob: "hsulab-backup-daily" }, 0),
        sample({ cronjob: "something-else" }, 1_800_000_000),
      ];
    },
    async queryRange() {
      return [];
    },
  };
  const read = await readBackups(prometheus, 1_800_000_600_000);
  assert.equal(seen[0], backupQuery);
  assert.ok(backupQuery.includes('namespace="hsulab-production"'));
  assert.deepEqual(read.schedules, [
    { name: "daily", lastSuccessAt: null },
    { name: "hourly", lastSuccessAt: new Date(1_800_000_000_000).toISOString() },
  ]);

  assert.equal((await harness({ prometheus, who: member }).backups()).status, 403);
  assert.equal((await harness({ prometheus, who: null }).backups(false)).status, 403);
  const body = (await (await harness({ prometheus }).backups()).json()) as {
    configured: boolean;
    schedules: unknown[];
  };
  assert.equal(body.configured, true);
  assert.equal(body.schedules.length, 2);
  assert.deepEqual(await (await harness().backups()).json(), { configured: false });
  assert.equal((await harness({ prometheus: fakePrometheus(true) }).backups()).status, 503);
});

test("WAF settings require a human administrator and a fresh strong session", async () => {
  const { registerWaf } = await import("../src/features/service-status/waf.ts");
  let writes = 0;
  const events: string[] = [];
  const app = new OpenAPIHono();
  let who = member;
  const select = async (input?: { mode: "monitor" | "protect" | "custom"; revision: string }) => {
    if (input) writes++;
    return { mode: input?.mode ?? ("protect" as const), revision: "1" };
  };
  registerWaf(
    {
      app,
      authenticateRequest: async () => who,
      db: {
        auditEvent: {
          create: async () => {
            events.push("requested");
            return { id: "1" };
          },
          update: async () => {
            events.push("success");
          },
        },
      },
    } as unknown as Parameters<typeof registerWaf>[0],
    null,
    select,
    async () => ({
      items: [
        {
          id: "710204ab-a431-41e5-9627-be0a00001234",
          time: 1,
          cursor: 1,
          country: "TW",
          method: "GET",
          path: "/test",
          site: "example.invalid",
          headers: {},
          ip: "192.0.2.1",
          protocol: "HTTP/1.1",
          blocked: false,
          rules: [{ name: "930130", zones: [] }],
        },
      ],
    }),
    async (update) => ({
      revision: "1",
      ready: false,
      ...(update?.value ?? { id: "standard", block: [], exceptions: [] }),
    }),
  );
  const url = "/api/v1/admin/status/waf";
  const edit = (body: object) =>
    app.request(url + "/policy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: "1", ...body }),
    });
  const add = {
    op: "add",
    event: "710204ab-a431-41e5-9627-be0a00001234",
    rule: "930130",
    action: "observe",
    permanent: false,
  };
  assert.equal((await app.request(url + "/policy")).status, 403);
  assert.equal((await edit(add)).status, 403);
  assert.equal((await app.request(url + "/events")).status, 403);
  const set = (revision: string, mode = "monitor") =>
    app.request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, mode }),
    });
  assert.equal((await app.request(url)).status, 403);
  assert.equal((await set("1")).status, 403);
  who = {
    ...admin,
    via: "cookie",
    user: { id: "admin" },
    factor: "PASSKEY",
    verifiedAt: new Date(0),
  } as Authenticated;
  assert.equal((await set("1")).status, 403);
  assert.equal((await edit(add)).status, 403);
  who = { ...who, verifiedAt: new Date() };
  for (const q of ["country=TW", "group=rule", "action=block&before=22"])
    assert.equal((await app.request(url + "/events?" + q)).status, 200);
  for (const q of ["group=ip", "country=usa", "event=fake", "before=-3", "action=allow"])
    assert.equal((await app.request(url + "/events?" + q)).status, 400);
  const detail = await app.request(url + "/events?site=hsulab.net");
  assert.equal(detail.status, 200);
  assert.match(detail.headers.get("cache-control") ?? "", /no-store/);
  assert.equal((await app.request(url + "/events?ref=bad")).status, 400);
  assert.equal((await set("1", "invalid")).status, 400);
  assert.equal((await set("2")).status, 409);
  assert.equal(writes, 0);
  assert.equal((await set("1")).status, 200);
  assert.equal(writes, 1);
  assert.deepEqual(events, ["requested", "success"]);
  assert.equal((await set("1", "custom")).status, 409);
  assert.equal((await edit({ ...add, site: "other" })).status, 400);
  assert.equal((await edit({ ...add, rule: "942100" })).status, 409);
  assert.equal((await edit({ ...add, revision: "2" })).status, 409);
  assert.equal((await edit({ op: "groups", block: ["fake"] })).status, 400);
  const saved = await edit(add);
  assert.equal(saved.status, 200);
  const entry = (await saved.json()).exceptions[0];
  assert.equal(entry.site, "example.invalid");
  assert.ok(Math.abs(entry.until - Date.now() / 1000 - 86400) < 5);
  assert.equal((await edit({ op: "groups", block: ["patch", "files"] })).status, 200);
  assert.deepEqual(events, [
    "requested",
    "success",
    "requested",
    "success",
    "requested",
    "success",
  ]);
});
