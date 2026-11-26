import { randomUUID } from "node:crypto";
import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole, sessionCookieName } from "../../lib/security.ts";
import { directoryWhere } from "../directory/access.ts";
import { canUseLabServices, manageableAppsWhere, requireAppAccess } from "../admin/app-access.ts";
import { createIconStorage, IconError, processIcon } from "./storage.ts";

const params = z.object({ id: z.uuid() });
const versionHeaders = z.object({ "if-match": z.union([z.uuid(), z.literal("none")]) });
const iconSaved = z
  .object({ ok: z.literal(true), iconId: z.uuid() })
  .openapi("ApplicationIconSaved");

/** Private reads, writes by the app's managers, immutable objects and compare-and-swap replacement. */
export function registerIconRoutes(
  context: RouteContext,
  storage = createIconStorage(context.config),
) {
  const { app, db, config, authenticate } = context;
  // ponytail: one decoder per API process; DB budgets coordinate all instances. Isolate decoding if demand grows.
  let uploading = false;

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps/{id}/icon",
      request: { params },
      responses: {
        200: {
          description: "Private processed icon",
          content: { "image/webp": { schema: z.string().openapi({ format: "binary" }) } },
        },
        401: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const id = c.req.valid("param").id;
      // Visible in the directory, or managed by this person (unlisted drafts too).
      const record = hasAdminRole(auth)
        ? await db.application.findUnique({ where: { id }, select: { id: true, iconId: true } })
        : ((await db.application.findFirst({
            where: {
              id,
              ...(await directoryWhere(db, config.NAS_OIDC_CLIENT_ID, auth.user, auth.roles)),
            },
            select: { id: true, iconId: true },
          })) ??
          (canUseLabServices(auth)
            ? await db.application.findFirst({
                where: { id, ...manageableAppsWhere(auth) },
                select: { id: true, iconId: true },
              })
            : null));
      if (!record?.iconId) return c.json({ error: "not_found" }, 404);
      if (!storage) return c.json({ error: "icon_storage_unavailable" }, 503);
      try {
        const bytes = await storage.read({ id: record.iconId, applicationId: record.id });
        if (!bytes) return c.json({ error: "not_found" }, 404);
        return new Response(new Uint8Array(bytes), {
          headers: {
            "Content-Type": "image/webp",
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline; filename=icon.webp",
          },
        });
      } catch {
        return c.json({ error: "icon_storage_unavailable" }, 503);
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/icon",
      request: {
        params,
        headers: versionHeaders,
        body: {
          required: true,
          content: {
            "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) },
          },
        },
      },
      responses: {
        200: json(iconSaved),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        413: json(errorSchema),
        415: json(errorSchema),
        429: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const id = c.req.valid("param").id;
      if (!(await requireAppAccess(db, config, auth, id)))
        return c.json({ error: "not_found" }, 404);
      if (!storage) return c.json({ error: "icon_storage_unavailable" }, 503);
      if (c.req.header("content-type") !== "application/octet-stream")
        return c.json({ error: "unsupported_icon" }, 415);
      const expected = c.req.valid("header")["if-match"];
      const iconId = expected === "none" ? null : expected;
      const record = await db.application.findFirst({
        where: { id, iconId },
        select: { id: true },
      });
      if (!record) return c.json({ error: "icon_version_conflict" }, 409);
      if (uploading) {
        c.header("Retry-After", "1");
        return c.json({ error: "rate_limited" }, 429);
      }
      uploading = true;
      try {
        const allowed = await db.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('hsulab.application-icons.budget', 0))::text`;
          const [usage] = await tx.$queryRaw<{ total: bigint; personal: bigint }[]>`
          SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE "actorId" = ${auth.user.id}::uuid) AS personal
          FROM "AuditEvent" WHERE "action" = 'application.icon.attempt' AND "createdAt" > NOW() - INTERVAL '1 minute'`;
          if (!usage || usage.total >= 20n || usage.personal >= 5n) return false;
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "application.icon.attempt",
              targetType: "application",
              targetId: id,
              outcome: "attempt",
            },
          });
          return true;
        });
        if (!allowed) {
          c.header("Retry-After", "60");
          return c.json({ error: "rate_limited" }, 429);
        }
        const body = await processIcon(Buffer.from(await c.req.arrayBuffer()));
        const object = await db.applicationIconObject.create({
          data: {
            id: randomUUID(),
            applicationId: id,
            expiresAt: new Date(Date.now() + 86_400_000),
          },
        });
        try {
          await storage.put(object, body);
          const updated = await db.$transaction(async (tx) => {
            const result = await tx.application.updateMany({
              where: { id, iconId },
              data: { iconId: object.id },
            });
            if (result.count !== 1) return false;
            await tx.applicationIconObject.update({
              where: { id: object.id },
              data: { expiresAt: null },
            });
            if (iconId)
              await tx.applicationIconObject.update({
                where: { id: iconId },
                data: { expiresAt: new Date() },
              });
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: "application.icon.update",
                targetType: "application",
                targetId: id,
                outcome: "success",
              },
            });
            return true;
          });
          if (!updated) return c.json({ error: "icon_version_conflict" }, 409);
          return c.json({ ok: true as const, iconId: object.id }, 200);
        } catch {
          return c.json({ error: "icon_storage_unavailable" }, 503);
        }
        // On any interrupted/failed upload, its recorded object expires in 24 hours; cleanup retries after restart.
      } catch (error) {
        if (error instanceof IconError)
          return c.json({ error: error.code }, error.code === "icon_too_large" ? 413 : 400);
        return c.json({ error: "icon_storage_unavailable" }, 503);
      } finally {
        uploading = false;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/icon/remove",
      request: { params, headers: versionHeaders },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!canUseLabServices(auth)) return c.json({ error: "forbidden" }, 403);
      const id = c.req.valid("param").id;
      if (!(await requireAppAccess(db, config, auth, id)))
        return c.json({ error: "not_found" }, 404);
      const expected = c.req.valid("header")["if-match"];
      if (expected === "none") return c.json({ error: "icon_version_conflict" }, 409);
      const done = await db.$transaction(async (tx) => {
        const result = await tx.application.updateMany({
          where: { id, iconId: expected },
          data: { iconId: null },
        });
        if (result.count !== 1) return false;
        await tx.applicationIconObject.update({
          where: { id: expected },
          data: { expiresAt: new Date() },
        });
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.icon.remove",
            targetType: "application",
            targetId: id,
            outcome: "success",
          },
        });
        return true;
      });
      return done
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "icon_version_conflict" }, 409);
    },
  );
}
