import { createRoute, z } from "@hono/zod-openapi";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";

const reportSchema = z.strictObject({
  route: z.enum([
    "/mailbox",
    "/account",
    "/account/nas",
    "/account/notifications",
    "/notifications",
    "/security",
    "/security/passkeys",
    "/security/authenticator",
    "/security/linked",
    "/security/sessions",
    "/security/tokens",
    "/admin/users",
    "/admin/apps",
    "/admin/routes",
    "/admin/mailboxes",
    "/admin/system",
    "/admin/nas",
    "/admin/tokens",
    "/admin/sync",
    "/status",
    "/cli",
    "/cli/devices",
    "/admin/audit",
    "/docs/gateway",
    "/connect",
    "/security/devices",
    "/",
    "/services/apps",
    "/services/routes",
    "/admin",
    "/admin/connect",
  ]),
  code: z.enum([
    "chunk_fetch_failed",
    "syntax_error",
    "uninitialized_binding",
    "undefined_reference",
    "render_failed",
  ]),
  errorName: z.enum(["Error", "TypeError", "ReferenceError", "SyntaxError", "other"]),
  build: z
    .string()
    .regex(/^\/assets\/index-[A-Za-z0-9_-]+\.js$/)
    .nullable(),
  asset: z
    .string()
    .regex(/^\/assets\/[A-Za-z0-9_-]+\.(?:js|css)$/)
    .nullable(),
  online: z.boolean(),
});

const ms = z.number().int().min(0).max(600_000);
/** A path with its IDs and query removed by the dashboard (`/machines/:id/live`, `/chunk/AppsPage`). */
const template = z
  .string()
  .max(160)
  .regex(
    /^\/(?:[A-Za-z][A-Za-z0-9-]{0,39}|:id)(?:\/(?:[A-Za-z][A-Za-z0-9-]{0,39}|:id)){0,11}$|^\/$/,
  );

/**
 * A request the dashboard waited on for long (≥ 4 s, or still pending at 10 s), with the
 * browser's own view of where the time went. Shapes and timings only: no IDs, queries, bodies.
 */
const slowRequestSchema = z
  .strictObject({
    kind: z.enum(["api", "connect", "stream", "chunk", "asset"]),
    method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]),
    path: template,
    /** The HTTP status; null while still pending or when the connection failed. */
    status: z.number().int().min(100).max(599).nullable(),
    pending: z.boolean(),
    durationMs: ms,
    /** Resource Timing phases (ms); null when the browser had no entry (pending, no TAO). */
    timing: z
      .strictObject({
        queued: ms,
        dns: ms,
        connect: ms,
        tls: ms,
        ttfb: ms,
        download: ms,
        protocol: z.string().max(16),
        /** 0: served from the HTTP cache (or a service worker) without network bytes. */
        transferSize: z.number().int().min(0).max(1_000_000_000),
      })
      .nullable(),
    serviceWorker: z.boolean(),
    visibility: z.enum(["visible", "hidden"]),
    online: z.boolean(),
    /** Requests to the same origin still open when this one was reported (this one included). */
    inflight: z.number().int().min(0).max(1000),
    /** The page it happened on, as a template. */
    page: template,
    build: z
      .string()
      .regex(/^\/assets\/index-[A-Za-z0-9_-]+\.js$/)
      .nullable(),
  })
  .openapi("ClientSlowRequest");

/** Bounded diagnostics only: raw error text, stack, page data and credentials are rejected. */
export function registerClientDiagnostics({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/client-errors",
      request: {
        body: { required: true, content: { "application/json": { schema: reportSchema } } },
      },
      responses: { 200: json(okSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const detail = c.req.valid("json");
      const stored = await db.$transaction(async (tx) => {
        const budget = `hsulab.client-errors.${auth.user.id}`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${budget}, 0))::text`;
        const count = await tx.auditEvent.count({
          where: {
            actorId: auth.user.id,
            action: "dashboard.route_error",
            createdAt: { gte: new Date(Date.now() - 60_000) },
          },
        });
        if (count >= 5) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "dashboard.route_error",
            targetType: "dashboard-route",
            targetId: detail.route,
            outcome: "reported",
            detail: { ...detail, userAgent: (c.req.header("user-agent") ?? "").slice(0, 200) },
          },
        });
        return true;
      });
      return stored ? c.json({ ok: true as const }, 200) : c.json({ error: "rate_limited" }, 429);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/client-diagnostics",
      description:
        "A slow or stalled request seen by the dashboard (at most 20 a minute per person), kept in the audit log as dashboard.slow_request.",
      request: {
        body: { required: true, content: { "application/json": { schema: slowRequestSchema } } },
      },
      responses: { 200: json(okSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const detail = c.req.valid("json");
      const stored = await db.$transaction(async (tx) => {
        const budget = `hsulab.client-slow.${auth.user.id}`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${budget}, 0))::text`;
        const count = await tx.auditEvent.count({
          where: {
            actorId: auth.user.id,
            action: "dashboard.slow_request",
            createdAt: { gte: new Date(Date.now() - 60_000) },
          },
        });
        if (count >= 20) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "dashboard.slow_request",
            targetType: "dashboard-request",
            targetId: detail.path,
            outcome: detail.pending ? "pending" : detail.status === null ? "failed" : "slow",
            detail: { ...detail, userAgent: (c.req.header("user-agent") ?? "").slice(0, 200) },
          },
        });
        return true;
      });
      return stored ? c.json({ ok: true as const }, 200) : c.json({ error: "rate_limited" }, 429);
    },
  );
}
