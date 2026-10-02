import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { errorSchema, okSchema, resetMfaSchema, userSecuritySchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { hasAdminRole, sessionCookieName } from "../../lib/security.ts";

const idParam = z.object({ id: z.uuid() });

/**
 * An administrator's view of someone's sign-in methods, and resetting their authenticator.
 * Administrators can reset but never read the factors themselves.
 */
export function registerAdminSecurityRoutes({
  app,
  db,
  config,
  mailer,
  authenticate,
}: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}/security",
      request: { params: idParam },
      responses: {
        200: json(userSecuritySchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const user = await db.user.findUnique({
        where: { id },
        include: {
          totp: true,
          identities: { select: { provider: true } },
          _count: {
            select: {
              passkeys: true,
              recoveryCodes: { where: { usedAt: null } },
              sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } } },
            },
          },
        },
      });
      if (!user) return c.json({ error: "not_found" }, 404);
      const totpEnabled = Boolean(user.totp?.confirmedAt);
      return c.json(
        {
          totpEnabled,
          recoveryCodesRemaining: totpEnabled ? user._count.recoveryCodes : 0,
          passkeys: user._count.passkeys,
          identities: user.identities.map((row) =>
            row.provider === "GITHUB" ? ("github" as const) : ("discord" as const),
          ),
          activeSessions: user._count.sessions,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users/{id}/mfa/reset",
      request: { params: idParam, body: json(resetMfaSchema) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const { reason } = c.req.valid("json");
      // Removes the authenticator and recovery codes and ends every session, so the person
      // signs in again and sets up a new authenticator; nothing is silently restored.
      const target = await db.$transaction(async (tx) => {
        const user = await tx.user.findUnique({ where: { id } });
        if (!user) return null;
        await tx.totpCredential.deleteMany({ where: { userId: id } });
        await tx.recoveryCode.deleteMany({ where: { userId: id } });
        await tx.mfaChallenge.deleteMany({ where: { userId: id } });
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "admin.mfa.reset",
            targetType: "user",
            targetId: id,
            outcome: "success",
            detail: { reason },
          },
        });
        return user;
      });
      if (!target) return c.json({ error: "not_found" }, 404);
      if (target.emailVerifiedAt) {
        try {
          await mailer.sendNotice(
            target.email,
            "HsuLab 驗證器已被重設",
            `管理員已重設您 HsuLab 帳號的驗證器與復原碼，並登出所有裝置。\n原因：${reason}\n請重新登入，並在「帳號安全」重新設定驗證器。若您不知情，請立即聯絡實驗室管理員。`,
          );
        } catch {
          process.stderr.write("Portal MFA reset notice could not be sent.\n");
        }
      }
      return c.json({ ok: true as const }, 200);
    },
  );
}
