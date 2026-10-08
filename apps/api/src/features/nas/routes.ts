import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole, isRecentSignIn, sessionCookieName } from "../../lib/security.ts";
import {
  accountView,
  acceptablePassword,
  nasGroups,
  applyNasAccount,
  nasUsername,
  setNasPassword,
} from "./accounts.ts";
import {
  nasAccountSchema,
  nasAssignmentSchema,
  nasLinksSchema,
  nasOverviewSchema,
  nasPasswordSchema,
  nasStrengthInput,
  nasStrengthSchema,
} from "./contracts.ts";
import { nasConfigured, NasError, passwordStrength, withDsm } from "./dsm.ts";

export function registerNasRoutes({ app, db, config, authenticate }: RouteContext): void {
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
    409: json(errorSchema),
    429: json(errorSchema),
    503: json(errorSchema),
  };
  const cookie = sessionCookieName(config.PUBLIC_ORIGIN);
  const links = {
    dsmUrl: config.NAS_DSM_URL,
    smbPath: config.NAS_API_ORIGIN ? `\\\\${new URL(config.NAS_API_ORIGIN).hostname}\\home` : null,
  };
  /** Per-person request budget across API replicas; strength checks have their own. */
  async function budget(actorId: string, action = "nas.request", limit = 12) {
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-budget:${actorId}`}, 0))::text`;
      if (
        (await tx.auditEvent.count({
          where: {
            actorId,
            action,
            createdAt: { gt: new Date(Date.now() - 60000) },
          },
        })) >= limit
      )
        return false;
      await tx.auditEvent.create({
        data: { actorId, action, targetType: "nas", outcome: "requested" },
      });
      return true;
    });
  }
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/nas",
      responses: { 200: json(nasOverviewSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, cookie));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const accounts = await db.nasAccount.findMany({
        include: { user: true },
        orderBy: { createdAt: "desc" },
        take: 500,
      });
      const nasApp = await db.application.findFirst({
        where: { oidcClientId: config.NAS_OIDC_CLIENT_ID },
        select: {
          id: true,
          enabled: true,
          roles: { select: { role: { select: { key: true, label: true } } } },
        },
      });
      const active = accounts.filter((account) => account.status !== "DISABLED");
      return c.json(
        {
          configured: nasConfigured(config),
          ...links,
          clientId: config.NAS_OIDC_CLIENT_ID,
          app: nasApp
            ? {
                id: nasApp.id,
                enabled: nasApp.enabled,
                clientId: config.NAS_OIDC_CLIENT_ID,
                roles: nasApp.roles.map((row) => row.role),
              }
            : null,
          groups: (["MEMBER", "ADMIN"] as const).map((tier) => ({
            tier,
            group: nasGroups[tier],
            accounts: active.filter((account) => account.tier === tier).length,
          })),
          connector: nasConfigured(config) ? (config.NAS_API_USERNAME ?? null) : null,
          items: accounts.map((account) => ({
            ...accountView(account),
            displayName: account.user.displayName,
            portalUsername: account.user.username,
            userStatus: account.user.status,
          })),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/nas",
      responses: {
        200: json(
          z.object({
            configured: z.boolean(),
            ...nasLinksSchema,
            account: nasAccountSchema.nullable(),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, cookie));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const account = await db.nasAccount.findUnique({ where: { userId: auth.user.id } });
      return c.json(
        {
          configured: nasConfigured(config),
          ...links,
          account: account ? accountView(account) : null,
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/admin/nas/accounts/{userId}",
      request: { params: z.object({ userId: z.uuid() }), body: json(nasAssignmentSchema) },
      responses: { 200: json(nasAccountSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, cookie));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      if (!isRecentSignIn(auth.verifiedAt)) return c.json({ error: "recent_login_required" }, 403);
      if (!nasConfigured(config)) return c.json({ error: "nas_not_configured" }, 503);
      if (!(await budget(auth.user.id))) return c.json({ error: "rate_limited" }, 429);
      const { userId } = c.req.valid("param");
      const input = c.req.valid("json");
      const result = await db.$transaction(
        async (tx) => {
          // ponytail: one transaction per NAS operation; use durable jobs if provisioning volume grows.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-account:${userId}`}, 0))::text`;
          const user = await tx.user.findUnique({ where: { id: userId } });
          if (!user) return { error: "not_found" as const };
          if (input.enabled && user.status !== "ACTIVE")
            return { error: "nas_user_not_active" as const };
          let account = await tx.nasAccount.findUnique({ where: { userId } });
          if (input.version !== (account?.version ?? 0))
            return { error: "nas_version_conflict" as const };
          if (!account && !input.enabled) return { error: "not_found" as const };
          account = account
            ? await tx.nasAccount.update({
                where: { userId },
                data: { tier: input.tier, status: "APPLYING", version: { increment: 1 } },
              })
            : await tx.nasAccount.create({
                data: {
                  userId,
                  username: nasUsername(config, userId, user.username),
                  tier: input.tier,
                },
              });
          let errorCode: string | null = null;
          try {
            const target = account;
            const nasUid = await withDsm(config, (sid) =>
              applyNasAccount(config, sid, target, user.email, input.enabled),
            );
            account = await tx.nasAccount.update({
              where: { userId },
              data: { nasUid, status: input.enabled ? "ACTIVE" : "DISABLED", errorCode: null },
            });
          } catch (error) {
            errorCode = error instanceof NasError ? error.message : "nas_invalid_response";
            account = await tx.nasAccount.update({
              where: { userId },
              data: { status: "ERROR", errorCode },
            });
          }
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "nas.assignment",
              targetType: "user",
              targetId: userId,
              outcome: errorCode ? "failed" : "success",
              detail: { tier: input.tier, enabled: input.enabled, errorCode },
            },
          });
          return errorCode ? { error: errorCode } : { account };
        },
        { timeout: 120000 },
      );
      if (result.error)
        return c.json(
          { error: result.error },
          result.error === "not_found"
            ? 404
            : result.error === "nas_version_conflict"
              ? 409
              : result.error === "nas_user_not_active"
                ? 400
                : 503,
        );
      return c.json(accountView(result.account!), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/nas/password-strength",
      request: { body: json(nasStrengthInput) },
      responses: { 200: json(nasStrengthSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, cookie));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      // Only people with a NAS account can have passwords scored by the NAS.
      if (!(await db.nasAccount.count({ where: { userId: auth.user.id, status: "ACTIVE" } })))
        return c.json({ error: "not_found" }, 404);
      if (!(await budget(auth.user.id, "nas.strength", 20)))
        return c.json({ error: "rate_limited" }, 429);
      try {
        const { password } = c.req.valid("json");
        const strength = await withDsm(config, (sid) => passwordStrength(config, sid, password));
        return c.json(
          {
            ...strength,
            acceptable: acceptablePassword(
              password,
              [auth.user.username, auth.user.email, auth.user.displayName],
              strength,
            ),
          },
          200,
        );
      } catch {
        return c.json({ error: "nas_unavailable" }, 503);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/nas/password",
      request: { body: json(nasPasswordSchema) },
      responses: { 200: json(nasAccountSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, cookie));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!isRecentSignIn(auth.verifiedAt)) return c.json({ error: "recent_login_required" }, 403);
      if (!(await budget(auth.user.id))) return c.json({ error: "rate_limited" }, 429);
      const userId = auth.user.id;
      const { password, version } = c.req.valid("json");
      const result = await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-account:${userId}`}, 0))::text`;
          const account = await tx.nasAccount.findUnique({ where: { userId } });
          if (!account) return { error: "not_found" };
          if (account.version !== version) return { error: "nas_version_conflict" };
          let errorCode: string | null = null;
          try {
            await withDsm(config, (sid) =>
              setNasPassword(config, sid, account, password, [
                auth.user.username,
                auth.user.email,
                auth.user.displayName,
              ]),
            );
          } catch (error) {
            errorCode = error instanceof NasError ? error.message : "nas_invalid_response";
          }
          await tx.auditEvent.create({
            data: {
              actorId: userId,
              action: "nas.password",
              targetType: "user",
              targetId: userId,
              outcome:
                errorCode === "nas_password_result_unknown"
                  ? "uncertain"
                  : errorCode
                    ? "failed"
                    : "success",
              detail: { errorCode },
            },
          });
          if (errorCode) {
            if (errorCode === "nas_password_result_unknown")
              await tx.nasAccount.update({
                where: { userId },
                data: { errorCode, version: { increment: 1 } },
              });
            return { error: errorCode };
          }
          return {
            account: await tx.nasAccount.update({
              where: { userId },
              data: { passwordSetAt: new Date(), errorCode: null, version: { increment: 1 } },
            }),
          };
        },
        { timeout: 60000 },
      );
      if (result.error)
        return c.json(
          { error: result.error },
          result.error === "not_found"
            ? 404
            : result.error === "nas_version_conflict"
              ? 409
              : result.error === "nas_password_too_weak"
                ? 400
                : 503,
        );
      return c.json(accountView(result.account!), 200);
    },
  );
}
