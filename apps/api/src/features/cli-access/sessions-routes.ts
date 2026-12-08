import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import type { Db } from "../../lib/db.ts";
import { centralSessionBindings } from "../../idp/oidc.ts";
import type { CliScopeName } from "./session.ts";

/**
 * CLI sessions as one resource (登入裝置 → CLI): list mine, revoke one, and lower one's scope to
 * `connect`. Lowering only: a connect-only session can never be raised again from the CLI or the
 * web, and it cannot manage CLI sessions at all (its scope does not allow these operations).
 */

const scopeName = (scope: CliScopeName): "full" | "connect" =>
  scope === "CONNECT" ? "connect" : "full";

const cliSessionSchema = z
  .object({
    id: z.uuid(),
    deviceLabel: z.string().nullable(),
    scope: z.enum(["full", "connect"]),
    machineId: z.uuid().nullable(),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    /** The session this request came from. */
    current: z.boolean(),
  })
  .openapi("CliSession");
const cliSessionListSchema = z
  .object({ items: z.array(cliSessionSchema) })
  .openapi("CliSessionList");
const rescopeSchema = z
  .object({ scope: z.literal("connect") })
  .strict()
  .openapi("CliSessionRescope");
const okSchema = z.object({ ok: z.literal(true) }).openapi("CliSessionRevoked");

/** The fields of one CLI session row the routes need. */
type CliSessionRow = {
  id: string;
  userId: string;
  sessionId: string;
  grantId: string | null;
  scope: CliScopeName;
  machineId: string | null;
  deviceLabel: string | null;
  createdAt: Date;
  lastUsedAt: Date | null;
};

/**
 * Who may list, lower or revoke a CLI session: its own person. A manager of the machine it was
 * started from may too, but Portal has no query for machine managers yet (Connect owns machine
 * ownership, and the bridge does not ask it), so only the own-person rule applies for now.
 */
export function mayManageCliSession(actor: { id: string }, row: Pick<CliSessionRow, "userId">) {
  return row.userId === actor.id;
}

/** A CLI session that is still usable: its central session is neither revoked nor expired. */
const activeSession = (now: Date) => ({ revokedAt: null, expiresAt: { gt: now } });

function itemOf(row: CliSessionRow, currentSessionId: string) {
  return {
    id: row.id,
    deviceLabel: row.deviceLabel,
    scope: scopeName(row.scope),
    machineId: row.machineId,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    current: row.sessionId === currentSessionId,
  };
}

async function findManageable(db: Db, id: string, actorId: string, now: Date) {
  const row = await db.cliSession.findFirst({
    where: { id, session: activeSession(now) },
    select: {
      id: true,
      userId: true,
      sessionId: true,
      grantId: true,
      scope: true,
      machineId: true,
      deviceLabel: true,
      createdAt: true,
      lastUsedAt: true,
    },
  });
  return row && mayManageCliSession({ id: actorId }, row) ? row : null;
}

export function registerCliSessionRoutes(context: RouteContext): void {
  const { app, db, config, authenticateRequest } = context;
  const idParam = z.object({ id: z.uuid() });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/cli-sessions",
      tags: ["帳號"],
      description:
        "My CLI sign-ins that are still usable, newest first. Each has its scope (full or connect), the enrolled machine it named (if any) and when it was last used.",
      responses: {
        200: json(cliSessionListSchema),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const rows = await db.cliSession.findMany({
        where: { userId: auth.user.id, session: activeSession(new Date()) },
        select: {
          id: true,
          userId: true,
          sessionId: true,
          grantId: true,
          scope: true,
          machineId: true,
          deviceLabel: true,
          createdAt: true,
          lastUsedAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      return c.json({ items: rows.map((row) => itemOf(row, auth.sessionId)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/cli-sessions/{id}/revoke",
      tags: ["帳號"],
      description:
        "Ends one of my CLI sign-ins: its central session, and with it its access and refresh tokens, at once.",
      request: { params: idParam },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const row = await findManageable(db, c.req.valid("param").id, auth.user.id, new Date());
      if (!row) return c.json({ error: "not_found" }, 404);
      const now = new Date();
      // The grant's own revocation ends the session and its artifacts; the session update is the
      // fallback for a sign-in whose binding has already gone.
      if (row.grantId) await centralSessionBindings(config, db).revokeByGrantId(row.grantId);
      await db.session.updateMany({
        where: { id: row.sessionId, revokedAt: null },
        data: { revokedAt: now },
      });
      await db.auditEvent.create({
        data: {
          actorId: auth.user.id,
          action: "cli.session_revoked",
          targetType: "session",
          targetId: row.sessionId,
          outcome: "success",
          detail: { scope: scopeName(row.scope), self: row.sessionId === auth.sessionId },
        },
      });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/cli-sessions/{id}/scope",
      tags: ["帳號"],
      description:
        "Lowers one of my CLI sign-ins to the `connect` scope: it may then only create HsuLab Connect tokens and read its own identity and status. Only downgrades are accepted; a connect-only sign-in cannot be raised again.",
      request: { params: idParam, body: json(rescopeSchema) },
      responses: {
        200: json(cliSessionSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const row = await findManageable(db, c.req.valid("param").id, auth.user.id, new Date());
      if (!row) return c.json({ error: "not_found" }, 404);
      if (row.scope !== "CONNECT") {
        await db.cliSession.updateMany({
          where: { id: row.id, scope: "FULL" },
          data: { scope: "CONNECT" },
        });
        await db.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "cli.scope_lowered",
            targetType: "session",
            targetId: row.sessionId,
            outcome: "success",
            detail: { from: "full", to: "connect" },
          },
        });
      }
      return c.json(itemOf({ ...row, scope: "CONNECT" }, auth.sessionId), 200);
    },
  );
}
