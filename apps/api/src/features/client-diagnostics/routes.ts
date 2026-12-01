import { createRoute, z } from "@hono/zod-openapi";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";

const reportSchema = z.strictObject({
  route: z.enum([
    "/apps",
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
    "/security/signing",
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
}
