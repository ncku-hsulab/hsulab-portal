import { createRoute } from "@hono/zod-openapi";
import { deleteCookie, getCookie } from "hono/cookie";
import { errorSchema, mfaVerifySchema, userSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { clientInfo } from "../../lib/device.ts";
import { mfaKey } from "../../lib/mfa.ts";
import { sessionDigest, effectiveRoles } from "../../lib/security.ts";
import { applySignIn, createSession, mfaCookieName, mfaCookiePath } from "./sign-in.ts";
import { consumeSecondFactor } from "./second-factor.ts";
import { hitsSoFar, rateLimit, takeHit } from "../../lib/rate-limit.ts";

const MAX_ATTEMPTS = 5;

/**
 * The second step after email or GitHub / Discord: an authenticator code or a single-use
 * recovery code. The pending challenge lives five minutes and allows five attempts.
 */
/** Wrong second-step codes per account across all its challenges (M3, 2026-12-09): ten an hour, then a lock. */
const SIGN_IN_MFA_FAILURES_ALLOWED = 10;
const signInMfaFailures = rateLimit(
  "signin-mfa-failure",
  SIGN_IN_MFA_FAILURES_ALLOWED,
  60 * 60_000,
);

export function registerMfaRoutes({ app, db, config, mailer, protection }: RouteContext): void {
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
      // The account's wrong codes across challenges: a new challenge does not reset the count.
      if ((await hitsSoFar(db, signInMfaFailures, userId)) >= SIGN_IN_MFA_FAILURES_ALLOWED)
        return c.json({ error: "too_many_attempts" }, 429);
      const stale = new Error("mfa_expired");
      let sessionToken: string | null;
      try {
        sessionToken = await db.$transaction(async (tx) => {
          // Reset and verification use the same lock order: user, then factor/session.
          await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
          const factor = await consumeSecondFactor(tx, {
            userId,
            key,
            otpSecret: config.OTP_SECRET,
            code: input.code,
            recoveryCode: input.recoveryCode,
            now,
          });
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
            // The second step is the factor that verified this session (TOTP or a recovery code).
            factor: factor === "totp" ? "TOTP" : "RECOVERY",
          });
        });
      } catch (error) {
        if (error === stale) return c.json({ error: "mfa_expired" }, 401);
        throw error;
      }
      if (!sessionToken) {
        const hit = await takeHit(db, signInMfaFailures, userId);
        // Told once, when the lock first holds: the account's own address, nothing else.
        if (hit.count === SIGN_IN_MFA_FAILURES_ALLOWED + 1)
          void mailer
            .sendNotice(
              challenge.user.email,
              "登入驗證碼輸錯太多次",
              "你的帳號在登入的第二步輸錯代碼太多次，一小時內無法再驗證。若不是你本人操作，請到「帳號安全」檢查登入方式與登入裝置。",
            )
            .catch(() => undefined);
        return c.json({ error: "invalid_code" }, 401);
      }
      deleteCookie(c, cookie, { path: mfaCookiePath, secure: cookie.startsWith("__Secure-") });
      applySignIn(c, config.PUBLIC_ORIGIN, { kind: "session", token: sessionToken });
      protection.rememberDevice(c);
      const { user } = challenge;
      return c.json(
        {
          id: user.id,
          username: user.username,
          email: user.email,
          displayName: user.displayName,
          status: user.status,
          roles: user.mfaRecoveryRequired
            ? []
            : effectiveRoles(
                user,
                user.roles.map((row) => row.role.key),
              ),
          recoveryRequired: user.mfaRecoveryRequired,
        },
        200,
      );
    },
  );
}
