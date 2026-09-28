import { createRoute } from "@hono/zod-openapi";
import { getCookie, setCookie } from "hono/cookie";
import { isTransactionWriteConflict } from "../../lib/db.ts";
import {
  errorSchema,
  okSchema,
  startEmailSchema,
  userSchema,
  verifyEmailSchema,
} from "../../http/contracts.ts";
import {
  codeDigest,
  equalHex,
  normalizedIdentity,
  randomCode,
  sessionCookieName,
  sessionDigest,
  sessionToken,
  SESSION_SECONDS,
} from "../../lib/security.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";

/** Email code sign-in and sign-out. */
export function registerAuthRoutes({
  app,
  db,
  config,
  mailer,
  origin,
  clearSessionCookie,
}: RouteContext): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/email/start",
      request: { body: json(startEmailSchema) },
      responses: { 200: json(okSchema), 400: json(errorSchema) },
    }),
    async (c) => {
      const identity = normalizedIdentity(c.req.valid("json").identity);
      const user = await db.user.findFirst({
        where: { OR: [{ username: identity }, { email: identity }], status: { not: "DISABLED" } },
      });
      if (!user) return c.json({ ok: true as const }, 200);
      const now = new Date();
      let challenge: { id: string; code: string } | null;
      try {
        challenge = await db.$transaction(
          async (tx) => {
            const recent = await tx.emailChallenge.findFirst({
              where: { userId: user.id },
              orderBy: { createdAt: "desc" },
            });
            if (recent && now.getTime() - recent.createdAt.getTime() < 60_000) return null;
            const dailyCount = await tx.emailChallenge.count({
              where: { userId: user.id, createdAt: { gt: new Date(now.getTime() - 86_400_000) } },
            });
            if (dailyCount >= 10) return null;
            const id = crypto.randomUUID();
            const code = randomCode();
            await tx.emailChallenge.create({
              data: {
                id,
                userId: user.id,
                codeHash: codeDigest(config.OTP_SECRET, id, code),
                expiresAt: new Date(now.getTime() + 600_000),
              },
            });
            return { id, code };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ ok: true as const }, 200);
        throw error;
      }
      if (!challenge) return c.json({ ok: true as const }, 200);
      try {
        await mailer.sendCode(user.email, challenge.code);
      } catch {
        try {
          await db.$transaction([
            db.emailChallenge.delete({ where: { id: challenge.id } }),
            db.auditEvent.create({
              data: {
                actorId: user.id,
                action: "auth.email.send",
                targetType: "user",
                targetId: user.id,
                outcome: "failure",
              },
            }),
          ]);
        } catch {
          process.stderr.write("Portal email delivery failure could not be audited.\n");
        }
        return c.json({ ok: true as const }, 200);
      }
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/email/verify",
      request: { body: json(verifyEmailSchema) },
      responses: { 200: json(userSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const { identity, code } = c.req.valid("json");
      const normalized = normalizedIdentity(identity);
      const user = await db.user.findFirst({
        where: {
          OR: [{ username: normalized }, { email: normalized }],
          status: { not: "DISABLED" },
        },
      });
      if (!user) return c.json({ error: "invalid_code" }, 401);
      const challenge = await db.emailChallenge.findFirst({
        where: { userId: user.id, consumedAt: null },
        orderBy: { createdAt: "desc" },
      });
      if (!challenge || challenge.expiresAt <= new Date() || challenge.attempts >= 5)
        return c.json({ error: "invalid_code" }, 401);
      const attempt = await db.emailChallenge.updateMany({
        where: {
          id: challenge.id,
          consumedAt: null,
          attempts: { lt: 5 },
          expiresAt: { gt: new Date() },
        },
        data: { attempts: { increment: 1 } },
      });
      if (
        attempt.count !== 1 ||
        !equalHex(challenge.codeHash, codeDigest(config.OTP_SECRET, challenge.id, code))
      )
        return c.json({ error: "invalid_code" }, 401);
      const token = sessionToken();
      const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000);
      let updated;
      try {
        updated = await db.$transaction(async (tx) => {
          const consumed = await tx.emailChallenge.updateMany({
            where: { id: challenge.id, consumedAt: null, expiresAt: { gt: new Date() } },
            data: { consumedAt: new Date() },
          });
          if (consumed.count !== 1) return null;
          const updatedUser = await tx.user.update({
            where: { id: user.id, status: { not: "DISABLED" } },
            data: { status: "ACTIVE", emailVerifiedAt: new Date() },
            include: { roles: { include: { role: true } } },
          });
          await tx.session.create({
            data: {
              userId: user.id,
              tokenHash: sessionDigest(token),
              authMethod: "EMAIL",
              expiresAt,
            },
          });
          await tx.auditEvent.create({
            data: {
              actorId: user.id,
              action: "auth.email",
              targetType: "user",
              targetId: user.id,
              outcome: "success",
            },
          });
          return updatedUser;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025")
          return c.json({ error: "invalid_code" }, 401);
        throw error;
      }
      if (!updated) return c.json({ error: "invalid_code" }, 401);
      setCookie(c, sessionCookieName(config.PUBLIC_ORIGIN), token, {
        path: "/",
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "Lax",
        maxAge: SESSION_SECONDS,
      });
      return c.json(
        {
          id: updated.id,
          username: updated.username,
          email: updated.email,
          displayName: updated.displayName,
          status: updated.status,
          roles: updated.roles.map((row) => row.role.key),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/logout",
      responses: { 200: json(okSchema) },
    }),
    async (c) => {
      const token = getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN));
      if (token)
        await db.session.updateMany({
          where: { tokenHash: sessionDigest(token), revokedAt: null },
          data: { revokedAt: new Date() },
        });
      clearSessionCookie(c);
      return c.json({ ok: true as const }, 200);
    },
  );
}
