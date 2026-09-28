import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { auditSchema, errorSchema } from "../../http/contracts.ts";
import { hasAdminRole, sessionCookieName } from "../../lib/security.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";

/** Audit events, newest first. */
export function registerAdminAuditRoutes({ app, db, config, authenticate }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/audit",
      request: { query: z.object({ before: z.uuid().optional() }) },
      responses: {
        200: json(z.array(auditSchema)),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { before } = c.req.valid("query");
      if (
        before &&
        !(await db.auditEvent.findUnique({ where: { id: before }, select: { id: true } }))
      )
        return c.json({ error: "invalid_cursor" }, 400);
      const rows = await db.auditEvent.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 51,
        ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      });
      const actors = await db.user.findMany({
        where: { id: { in: rows.flatMap((event) => (event.actorId ? [event.actorId] : [])) } },
        select: { id: true, displayName: true },
      });
      const actorNames = new Map(actors.map((actor) => [actor.id, actor.displayName]));
      return c.json(
        rows.map((event) => ({
          id: event.id,
          actorId: event.actorId,
          actorName: event.actorId ? (actorNames.get(event.actorId) ?? null) : null,
          action: event.action,
          targetType: event.targetType,
          targetId: event.targetId,
          outcome: event.outcome,
          createdAt: event.createdAt.toISOString(),
        })),
        200,
      );
    },
  );
}
