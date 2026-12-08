import { createHash, timingSafeEqual } from "node:crypto";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Config } from "../../lib/config.ts";
import { metrics, processMetrics } from "../../lib/metrics.ts";

const digest = (value: string) => createHash("sha256").update(value).digest();

processMetrics(metrics, "hsulab_portal_process");

/**
 * GET /api/v1/internal/metrics: Prometheus text for this replica. Prometheus scrapes each pod on
 * the API port with the same bearer it uses for the probe target list (PROBE_SD_TOKEN); 404
 * when no token is configured. Left out of the OpenAPI document, like the other scrape paths.
 */
export function registerMetricsRoute(app: OpenAPIHono, config: Config): void {
  app.get("/api/v1/internal/metrics", (c) => {
    const token = config.PROBE_SD_TOKEN;
    if (!token) return c.json({ error: "not_found" }, 404);
    const header = c.req.header("authorization") ?? "";
    if (!header.startsWith("Bearer ") || !timingSafeEqual(digest(header.slice(7)), digest(token)))
      return c.json({ error: "unauthorized" }, 401);
    return c.body(metrics.render(), 200, {
      "content-type": "text/plain; version=0.0.4; charset=utf-8",
    });
  });
}
