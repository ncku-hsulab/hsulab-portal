import { createRoute } from "@hono/zod-openapi";
import { deleteCookie, getCookie } from "hono/cookie";
import { errorSchema, mfaVerifySchema, userSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { clientInfo } from "../../lib/device.ts";
import { decryptSecret, mfaKey, recoveryCodeHash, totpStep } from "../../lib/mfa.ts";
import { sessionDigest } from "../../lib/security.ts";
import { applySignIn, createSession, mfaCookieName, mfaCookiePath } from "./sign-in.ts";

const MAX_ATTEMPTS = 5;

/**
 * The second step after email or GitHub / Discord: an authenticator code or a single-use
 * recovery code. The pending challenge lives five minutes and allows five attempts.
 */
export function registerMfaRoutes({ app, db, config }: RouteContext): void {
  const key = mfaKey(config.MFA_ENCRYPTION_KEY);
  const cookie = mfaCookieName(config.PUBLIC_ORIGIN);

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/mfa/verify",
      request: { body: json(mfaVerifySchema) },
      responses: { 200: json(userSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const token = getCookie(c, cookie);
      if (!token) return c.json({ error: "mfa_expired" }, 401);
      const now = new Date();
      const challenge = await db.mfaChallenge.findUnique({
        where: { tokenHash: sessionDigest(token) },
        include: { user: { include: { roles: { include: { role: true } } } } },
      });
      if (
        !challenge ||
        challenge.consumedAt ||
        challenge.expiresAt <= now ||
        challenge.user.status !== "ACTIVE"
      )
        return c.json({ error: "mfa_expired" }, 401);
      const attempt = await db.mfaChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null, attempts: { lt: MAX_ATTEMPTS } },
        data: { attempts: { increment: 1 } },
      });
      if (attempt.count !== 1) return c.json({ error: "too_many_attempts" }, 429);

      const userId = challenge.userId;
      const stale = new Error("mfa_expired");
      let sessionToken: string | null;
      try {
        sessionToken = await db.$transaction(async (tx) => {
          let factor: "totp" | "recovery_code" | null = null;
          if (input.code !== undefined && key) {
            const totp = await tx.totpCredential.findUnique({ where: { userId } });
            if (totp?.confirmedAt) {
              const step = totpStep(
                decryptSecret(key, totp.secretCiphertext),
                input.code,
                totp.lastUsedStep,
              );
              if (step !== null) {
                const used = await tx.totpCredential.updateMany({
                  where: {
                    userId,
                    secretCiphertext: totp.secretCiphertext,
                    confirmedAt: { not: null },
                    OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: step } }],
                  },
                  data: { lastUsedStep: step },
                });
                if (used.count === 1) factor = "totp";
              }
            }
          } else if (input.recoveryCode !== undefined) {
            const used = await tx.recoveryCode.updateMany({
              where: {
                userId,
                codeHash: recoveryCodeHash(config.OTP_SECRET, input.recoveryCode),
                usedAt: null,
              },
              data: { usedAt: now },
            });
            if (used.count === 1) factor = "recovery_code";
          }
          if (!factor) return null;
          const consumed = await tx.mfaChallenge.updateMany({
            where: {
              id: challenge.id,
              consumedAt: null,
              expiresAt: { gt: new Date() },
              user: { status: "ACTIVE" },
            },
            data: { consumedAt: new Date() },
          });
          // A losing request must roll back its factor use as well as the challenge/session.
          if (consumed.count !== 1) throw stale;
          await tx.auditEvent.create({
            data: {
              actorId: userId,
              action: "auth.mfa",
              targetType: "user",
              targetId: userId,
              outcome: "success",
              detail: { factor, firstFactor: challenge.method },
            },
          });
          return createSession(tx, {
            userId,
            method: challenge.method,
            meta: clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS),
          });
        });
      } catch (error) {
        if (error === stale) return c.json({ error: "mfa_expired" }, 401);
        throw error;
      }
      if (!sessionToken) return c.json({ error: "invalid_code" }, 401);
      deleteCookie(c, cookie, { path: mfaCookiePath, secure: cookie.startsWith("__Secure-") });
      applySignIn(c, config.PUBLIC_ORIGIN, { kind: "session", token: sessionToken });
      const { user } = challenge;
      return c.json(
        {
          id: user.id,
          username: user.username,
          email: user.email,
          displayName: user.displayName,
          status: user.status,
          roles: user.roles.map((row) => row.role.key),
        },
        200,
      );
    },
  );
}
