import { createHash, timingSafeEqual } from "node:crypto";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import { hasAdminRole, sessionCookieName } from "../../lib/security.ts";
import { readCluster, type ClusterDetail } from "./cluster.ts";
import { readIncidents, type IncidentLog } from "./incidents.ts";
import {
  RANGE_KEYS,
  readDetail,
  readOverview,
  type Overview,
  type ServiceDetail,
} from "./monitoring.ts";
import { prometheusClient, type Prometheus } from "./prometheus.ts";
import { PROBE_ID, probeTargets, toHttpSd } from "./targets.ts";

const CACHE_MS = 30_000;
const FAILURE_CACHE_MS = 10_000;

/** One shared answer per key for a short time; concurrent readers wait on the same request. */
export function shortCache<T>(now: () => number = Date.now) {
  const entries = new Map<string, { until: number; value: Promise<T> }>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const time = now();
    const hit = entries.get(key);
    if (hit && hit.until > time) return hit.value;
    for (const [entryKey, entry] of entries) if (entry.until <= time) entries.delete(entryKey);
    if (entries.size >= 200) entries.clear();
    const value = load();
    const entry = { until: time + CACHE_MS, value };
    entries.set(key, entry);
    value.catch(() => {
      entry.until = Math.min(entry.until, now() + FAILURE_CACHE_MS);
    });
    return value;
  };
}

const targetSchema = {
  id: z.string(),
  name: z.string(),
  kind: z.enum(["core", "route"]),
  category: z.string().nullable(),
  url: z.url(),
  ingress: z.enum(["wan", "internal"]).nullable(),
};
const ratio = z.number().min(0).max(1).nullable();
const slotsOf = (item: z.ZodType, description: string) =>
  z.array(item).openapi({ description: `${description}, oldest first; null where no data` });
const summaryFields = {
  ...targetSchema,
  state: z.enum(["up", "down", "unknown"]),
  uptime: z.object({ day: ratio, week: ratio, month: ratio }),
  latencyMs: z.number().int().nullable(),
  latencyP95Ms: z.number().int().nullable(),
  certExpiresAt: z.iso.datetime().nullable(),
  history: slotsOf(ratio, "Share of successful probes per history slot"),
  latencyTrend: slotsOf(z.number().int().nullable(), "Average response time (ms) per trend slot"),
};
const serviceSummarySchema = z.object(summaryFields).openapi("ServiceSummary");
const monitoringSchema = z
  .discriminatedUnion("configured", [
    z.object({ configured: z.literal(false) }),
    z.object({
      configured: z.literal(true),
      checkedAt: z.iso.datetime(),
      historyEnd: z.iso.datetime(),
      historyStepSeconds: z.number().int(),
      trendStepSeconds: z.number().int(),
      services: z.array(serviceSummarySchema),
    }),
  ])
  .openapi("ServiceMonitoring");
const incidentFields = {
  start: z.iso.datetime(),
  end: z.iso.datetime().nullable().openapi({ description: "null while ongoing" }),
  seconds: z.number().int(),
};
const rangeSchema = z.enum(RANGE_KEYS);
const serviceDetailSchema = z
  .object({
    ...summaryFields,
    checkedAt: z.iso.datetime(),
    range: rangeSchema,
    stepSeconds: z.number().int(),
    latency: z.object({
      p50: slotsOf(z.number().int().nullable(), "Median response time (ms) per slot"),
      p95: slotsOf(z.number().int().nullable(), "95th percentile response time (ms) per slot"),
    }),
    availability: slotsOf(ratio, "Share of successful probes per slot"),
    incidents: z.array(z.object(incidentFields)),
    incidentStepSeconds: z.number().int(),
    lastChangeAt: z.iso.datetime().nullable(),
  })
  .openapi("ServiceDetail");
const incidentLogSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    since: z.iso.datetime(),
    stepSeconds: z.number().int(),
    incidents: z.array(
      z.object({ ...incidentFields, serviceId: z.string(), serviceName: z.string() }),
    ),
    truncated: z.boolean(),
  })
  .openapi("IncidentLog");
const trend = (item: z.ZodType) => z.object({ now: item, series: slotsOf(item, "Value per slot") });
const usageTrend = trend(ratio);
const countTrend = trend(z.number().nullable());
const clusterSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    nodeStepSeconds: z.number().int(),
    workloadStepSeconds: z.number().int(),
    nodes: z.array(
      z.object({
        name: z.string(),
        cpu: usageTrend,
        memory: usageTrend.extend({ totalBytes: z.number().nullable() }),
        disks: z.array(usageTrend.extend({ mount: z.string(), sizeBytes: z.number().nullable() })),
        network: z
          .object({ receive: countTrend, transmit: countTrend })
          .openapi({ description: "Bytes per second on physical interfaces" }),
      }),
    ),
    workloads: z.array(
      z.object({
        namespace: z.string(),
        name: z.string(),
        kind: z.enum(["deployment", "statefulset"]),
        cpu: countTrend.openapi({ description: "CPU cores" }),
        memory: countTrend.openapi({ description: "Working-set bytes" }),
      }),
    ),
    volumes: z.array(
      z.object({
        claims: z.array(z.object({ namespace: z.string(), name: z.string() })),
        capacityBytes: z.number(),
        availableBytes: z.number(),
      }),
    ),
    pods: z.object({
      namespace: z.string(),
      notReady: z.array(z.string()),
      restarts: z.object({
        total: z.number().int(),
        pods: z.array(z.object({ name: z.string(), count: z.number().int() })),
      }),
    }),
  })
  .openapi("ClusterDetail");
const httpSdSchema = z
  .array(
    z.object({
      targets: z.array(z.string()).length(1),
      labels: z.record(z.string(), z.string()),
    }),
  )
  .openapi("ProbeTargets");

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * 服務狀態: probe targets for Prometheus (bearer token) and the admin status read from
 * Prometheus, cached briefly so opening the page many times never multiplies the queries.
 */
export function registerServiceStatusRoutes(
  { app, db, config, authenticate }: RouteContext,
  prometheus: Prometheus | null = config.PROMETHEUS_URL
    ? prometheusClient(config.PROMETHEUS_URL)
    : null,
) {
  const cache = shortCache<Overview>();
  const detailCache = shortCache<ServiceDetail>();
  const clusterCache = shortCache<ClusterDetail>();
  const incidentCache = shortCache<IncidentLog>();
  const overview = (client: Prometheus) =>
    cache("overview", async () => readOverview(client, await probeTargets(db, config)));
  const incidents = (client: Prometheus) =>
    incidentCache("incidents", async () => readIncidents(client, await probeTargets(db, config)));

  async function isAdmin(c: Context) {
    const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
    return Boolean(auth && hasAdminRole(auth));
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/internal/probe-targets",
      description:
        "Prometheus http_sd target list. Requires `Authorization: Bearer PROBE_SD_TOKEN`; 404 when no token is configured.",
      responses: {
        200: json(httpSdSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const token = config.PROBE_SD_TOKEN;
      if (!token) return c.json({ error: "not_found" }, 404);
      const header = c.req.header("authorization") ?? "";
      if (!header.startsWith("Bearer ") || !timingSafeEqual(digest(header.slice(7)), digest(token)))
        return c.json({ error: "unauthorized" }, 401);
      return c.json(toHttpSd(await probeTargets(db, config)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status/monitoring",
      responses: {
        200: json(monitoringSchema),
        403: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!(await isAdmin(c))) return c.json({ error: "forbidden" }, 403);
      if (!prometheus) return c.json({ configured: false as const }, 200);
      try {
        return c.json({ configured: true as const, ...(await overview(prometheus)) }, 200);
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status/incidents",
      description: "Outages of every probed service in the last 30 days, newest first.",
      responses: {
        200: json(incidentLogSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!(await isAdmin(c))) return c.json({ error: "forbidden" }, 403);
      if (!prometheus) return c.json({ error: "monitoring_not_configured" }, 404);
      try {
        return c.json(await incidents(prometheus), 200);
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status/cluster",
      description: "Node, workload and volume figures over the last 24 hours.",
      responses: {
        200: json(clusterSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!(await isAdmin(c))) return c.json({ error: "forbidden" }, 403);
      if (!prometheus) return c.json({ error: "monitoring_not_configured" }, 404);
      try {
        return c.json(await clusterCache("cluster", () => readCluster(prometheus)), 200);
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status/monitoring/{id}",
      request: {
        params: z.object({ id: z.string().max(64) }),
        query: z.object({ range: rangeSchema.default("24h") }),
      },
      responses: {
        200: json(serviceDetailSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!(await isAdmin(c))) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const { range } = c.req.valid("query");
      if (!prometheus) return c.json({ error: "monitoring_not_configured" }, 404);
      if (!PROBE_ID.test(id)) return c.json({ error: "not_found" }, 404);
      let current;
      try {
        current = await overview(prometheus);
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
      const summary = current.services.find((service) => service.id === id);
      if (!summary) return c.json({ error: "not_found" }, 404);
      try {
        return c.json(
          await detailCache(`${id}:${range}`, () =>
            readDetail(prometheus, summary, range, () => incidents(prometheus)),
          ),
          200,
        );
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );
}
