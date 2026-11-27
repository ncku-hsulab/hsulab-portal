import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole, isRecentSignIn, sessionCookieName } from "../../lib/security.ts";
import { accountView, acceptablePassword, nasTierGroups, setNasPassword } from "./accounts.ts";
import {
  nasAccountSchema,
  nasLinksSchema,
  nasOverviewSchema,
  nasPasswordSchema,
  nasStrengthInput,
  nasStrengthSchema,
} from "./contracts.ts";
import { nasConfigured, NasError, passwordStrength, withDsm } from "./dsm.ts";
import { clearNasVault } from "./vault.ts";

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
          automaticSync: config.NAS_SYNC_ENABLED,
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
            groups: [...nasTierGroups[tier]],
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
      method: "post",
      path: "/api/v1/me/nas/password-strength",
      request: { body: json(nasStrengthInput) },
      responses: { 200: json(nasStrengthSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, cookie));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      // Only people with a NAS account can have passwords scored by the NAS.
      if (
        !auth.user.nasTier ||
        !(await db.nasAccount.count({
          where: { userId: auth.user.id, status: "ACTIVE", tier: auth.user.nasTier },
        }))
      )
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
          await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
          const owner = await tx.user.findUnique({ where: { id: userId } });
          const account = await tx.nasAccount.findUnique({ where: { userId } });
          if (!account) return { error: "not_found" };
          if (!owner || owner.status !== "ACTIVE" || owner.nasTier !== account.tier)
            return { error: "nas_account_disabled" };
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
            if (errorCode === "nas_password_result_unknown") {
              // The stored copy may no longer match what DSM has.
              await clearNasVault(tx, userId);
              await tx.nasAccount.update({
                where: { userId },
                data: { errorCode, version: { increment: 1 } },
              });
            }
            return { error: errorCode };
          }
          // The browser stores a new encrypted copy afterwards, if the Passkey supports it.
          await clearNasVault(tx, userId);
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
            : result.error === "nas_account_disabled"
              ? 403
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
