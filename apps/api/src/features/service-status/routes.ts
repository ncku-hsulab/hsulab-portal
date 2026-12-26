import { wanState } from "./network.ts";
import { failureRuns, INCIDENT_STEP_SECONDS, INCIDENT_WINDOW_SECONDS } from "./incidents.ts";
import { registerWaf } from "./waf.ts";
import { createHash, timingSafeEqual } from "node:crypto";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { json, type RouteContext } from "../../http/context.ts";
import { appSectionSchema, errorSchema } from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { readBackups, type Backups } from "./backups.ts";
import { readCluster, type ClusterDetail } from "./cluster.ts";
import { readIncidents, type IncidentLog } from "./incidents.ts";
import {
  PHASES,
  RANGE_KEYS,
  readDetail,
  readOverview,
  type Overview,
  type ServiceDetail,
} from "./monitoring.ts";
import { prometheusClient, type Prometheus } from "./prometheus.ts";
import { PROBE_ID, probeTargets, toHttpSd } from "./targets.ts";
import { forViewer, incidentsForViewer } from "./viewer.ts";
import { shortCache } from "../../lib/short-cache.ts";
import { canUseLabServices } from "../admin/app-access.ts";

const targetSchema = {
  id: z.string(),
  name: z.string(),
  kind: z.enum(["core", "route"]),
  category: z.string().nullable(),
  url: z.url().nullable().openapi({
    description:
      "Probed address; null for members when it is not public (LAN/VPN routes, NAS, mail)",
  }),
  ingress: z.enum(["wan", "internal"]).nullable(),
  section: appSectionSchema,
  owner: z.string().nullable().openapi({ description: "成員的應用 only: the member who runs it" }),
};
const ratio = z.number().min(0).max(1).nullable();
const slotsOf = (item: z.ZodType, description: string) =>
  z.array(item).openapi({ description: `${description}, oldest first; null where no data` });
const summaryFields = {
  ...targetSchema,
  state: z.enum(["up", "down", "unknown"]),
  uptime: z.object({ day: ratio, week: ratio, month: ratio }),
  latencyMs: z.number().int().nullable().openapi({
    description: "Server response time (blackbox processing + transfer phases), latest probe",
  }),
  latencyP95Ms: z.number().int().nullable().openapi({
    description: "95th percentile of the server response time over 24 hours",
  }),
  totalMs: z.number().int().nullable().openapi({
    description: "Whole probe time of the latest probe, including DNS and a new TCP/TLS connection",
  }),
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
      p50: slotsOf(z.number().int().nullable(), "Median server response time (ms) per slot"),
      p95: slotsOf(
        z.number().int().nullable(),
        "95th percentile server response time (ms) per slot",
      ),
    }),
    total: z.object({
      p50: slotsOf(z.number().int().nullable(), "Median whole probe time (ms) per slot"),
      p95: slotsOf(z.number().int().nullable(), "95th percentile whole probe time (ms) per slot"),
    }),
    phasesMs: z
      .object(
        Object.fromEntries(PHASES.map((phase) => [phase, z.number().int().nullable()])) as Record<
          (typeof PHASES)[number],
          z.ZodNullable<z.ZodNumber>
        >,
      )
      .openapi({ description: "Average time (ms) of each request phase over the range" }),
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
const backupsSchema = z
  .discriminatedUnion("configured", [
    z.object({ configured: z.literal(false) }),
    z.object({
      configured: z.literal(true),
      checkedAt: z.iso.datetime(),
      schedules: z.array(
        z.object({
          name: z.string().openapi({ description: "Backup schedule, e.g. hourly or daily" }),
          lastSuccessAt: z.iso.datetime().nullable(),
        }),
      ),
    }),
  ])
  .openapi("BackupStatus");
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
 * 服務狀態: probe targets for Prometheus (bearer token), and the status read from Prometheus
 * for every active member (services, incidents; members see no internal addresses) and for
 * administrators (also the cluster). Cached briefly so opening the page many times never
 * multiplies the queries.
 */
export function registerServiceStatusRoutes(
  context: RouteContext,
  prometheus: Prometheus | null = context.config.PROMETHEUS_URL
    ? prometheusClient(context.config.PROMETHEUS_URL)
    : null,
) {
  const { app, db, config, authenticateRequest } = context;
  registerWaf(context, prometheus);

  const networkCache = shortCache<{
    state: "unknown" | "down" | "up";
    stepSeconds: number;
    incidents: ReturnType<typeof failureRuns>;
  }>();
  const networkSchema = z
    .object({
      state: z.enum(["unknown", "down", "up"]),
      stepSeconds: z.number().int(),
      incidents: z.array(z.object(incidentFields)),
    })
    .openapi("NetworkStatus");
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/status/network",
      responses: { 200: json(networkSchema), 403: json(errorSchema), 503: json(errorSchema) },
    }),
    async (c) => {
      if (!(await viewer(c))) return c.json({ error: "forbidden" }, 403);
      if (!prometheus) return c.json({ error: "monitoring_unavailable" }, 503);
      try {
        return c.json(
          await networkCache("network", async () => {
            const end = Math.floor(Date.now() / 60000) * 60;
            const [current, history] = await Promise.all([
              prometheus.query(wanState, end),
              prometheus.queryRange(
                "max_over_time((" + wanState + ")[5m:1m]) == 1",
                end - INCIDENT_WINDOW_SECONDS,
                end,
                INCIDENT_STEP_SECONDS,
              ),
            ]);
            return {
              state: current[0]?.value === 1 ? "down" : current[0]?.value === 0 ? "up" : "unknown",
              stepSeconds: INCIDENT_STEP_SECONDS,
              incidents: failureRuns(history[0], INCIDENT_STEP_SECONDS, end),
            };
          }),
          200,
        );
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );
  const cache = shortCache<Overview>();
  const detailCache = shortCache<ServiceDetail>();
  const clusterCache = shortCache<ClusterDetail>();
  const incidentCache = shortCache<IncidentLog>();
  const backupCache = shortCache<Backups>();
  const overview = (client: Prometheus) =>
    cache("overview", async () => readOverview(client, await probeTargets(db, config)));
  const incidents = (client: Prometheus) =>
    incidentCache("incidents", async () => readIncidents(client, await probeTargets(db, config)));

  /** Who is reading: null when not an active member or administrator. */
  async function viewer(c: Context): Promise<{ admin: boolean } | null> {
    const auth = await authenticateRequest(c);
    if (!canUseLabServices(auth)) return null;
    return { admin: hasAdminRole(auth) };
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
      path: "/api/v1/status/monitoring",
      description:
        "Uptime and response time of every probed service, for members and administrators. Members see public addresses only.",
      responses: {
        200: json(monitoringSchema),
        403: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const who = await viewer(c);
      if (!who) return c.json({ error: "forbidden" }, 403);
      if (!prometheus) return c.json({ configured: false as const }, 200);
      try {
        const current = await overview(prometheus);
        const services = current.services.map((service) => forViewer(service, who.admin));
        return c.json({ configured: true as const, ...current, services }, 200);
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/status/incidents",
      description:
        "Outages of every probed service in the last 30 days, newest first; for members and administrators.",
      responses: {
        200: json(incidentLogSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const who = await viewer(c);
      if (!who) return c.json({ error: "forbidden" }, 403);
      if (!prometheus) return c.json({ error: "monitoring_not_configured" }, 404);
      try {
        const log = await incidents(prometheus);
        if (who.admin) return c.json(log, 200);
        return c.json(incidentsForViewer(log, (await overview(prometheus)).services, false), 200);
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status/cluster",
      description:
        "Node, workload and volume figures over the last 24 hours; administrators only (node, namespace and pod names are internal).",
      responses: {
        200: json(clusterSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!(await viewer(c))?.admin) return c.json({ error: "forbidden" }, 403);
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
      path: "/api/v1/admin/status/backups",
      description:
        "When each backup CronJob last succeeded (kube-state-metrics, the series the backup alerts read); administrators only.",
      responses: {
        200: json(backupsSchema),
        403: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!(await viewer(c))?.admin) return c.json({ error: "forbidden" }, 403);
      if (!prometheus) return c.json({ configured: false as const }, 200);
      try {
        const backups = await backupCache("backups", () => readBackups(prometheus));
        return c.json({ configured: true as const, ...backups }, 200);
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/status/monitoring/{id}",
      description: "One service over a range; for members and administrators.",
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
      const who = await viewer(c);
      if (!who) return c.json({ error: "forbidden" }, 403);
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
          forViewer(
            await detailCache(`${id}:${range}`, () =>
              readDetail(prometheus, summary, range, () => incidents(prometheus)),
            ),
            who.admin,
          ),
          200,
        );
      } catch {
        return c.json({ error: "monitoring_unavailable" }, 503);
      }
    },
  );
}
