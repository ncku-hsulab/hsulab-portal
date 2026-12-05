import { createRoute } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import {
  errorSchema,
  mfaRequiredSchema,
  okSchema,
  startEmailSchema,
  userSchema,
  verifyEmailSchema,
} from "../../http/contracts.ts";
import { normalizedIdentity, sessionCookieName, sessionDigest } from "../../lib/security.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import { clientInfo } from "../../lib/device.ts";
import { tooManyRequests } from "../../http/api-guard.ts";
import { applySignIn, prepareSignIn } from "./sign-in.ts";
import { checkEmailCode, consumeEmailCode, issueEmailCode } from "./email-code.ts";
import type { RouteContext } from "../../http/context.ts";
import { accountActivated, userActivated } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import { json } from "../../http/context.ts";

/** Email code sign-in and sign-out. */
export function registerAuthRoutes({
  app,
  db,
  config,
  mailer,
  clearSessionCookie,
  protection,
}: RouteContext): void {
  // Per visitor address (outside trusted networks): bounds one source spraying many accounts
  // with codes or guesses; going past it blocks the address for a while (sign-in protection).
  // Per-account cooldown, quota and attempts are kept with the codes themselves, plus a block
  // after repeated wrong codes for one typed email or username.

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/email/start",
      request: { body: json(startEmailSchema) },
      description:
        "Sends a sign-in code when the account exists. The answer is the same either way, also when this address or account must wait. With Turnstile on, send the token in `X-HsuLab-Challenge` (403 `challenge_required` without one).",
      responses: { 200: json(okSchema), 400: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      // Decided before any lookup, so it says nothing about whether an account exists.
      const verdict = await protection.check(c, { rule: "emailStart", action: "sign_in" });
      if (!verdict.ok && verdict.reason === "challenge")
        return c.json({ error: "challenge_required" }, 403);
      // Blocked: the same answer, and no code. The page says a code may not come when there
      // were too many tries.
      if (!verdict.ok) return c.json({ ok: true as const }, 200);
      const identity = normalizedIdentity(c.req.valid("json").identity);
      if (await protection.accountBlocked(identity)) return c.json({ ok: true as const }, 200);
      const user = await db.user.findFirst({
        where: { OR: [{ username: identity }, { email: identity }], status: { not: "DISABLED" } },
      });
      // Every outcome looks the same, so the response never reveals whether an account exists.
      if (user) await issueEmailCode(db, config, mailer, user.id, "SIGN_IN");
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/email/verify",
      request: { body: json(verifyEmailSchema) },
      responses: {
        200: json(userSchema),
        202: json(mfaRequiredSchema),
        401: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const verdict = await protection.check(c, { rule: "emailVerify" });
      if (!verdict.ok) return tooManyRequests(c, verdict.retryAfter);
      const { identity, code } = c.req.valid("json");
      const normalized = normalizedIdentity(identity);
      const wait = await protection.accountBlocked(normalized);
      if (wait) return tooManyRequests(c, wait, "too_many_attempts");
      const user = await db.user.findFirst({
        where: {
          OR: [{ username: normalized }, { email: normalized }],
          status: { not: "DISABLED" },
        },
      });
      if (!user) {
        await protection.accountFailure(c, normalized);
        return c.json({ error: "invalid_code" }, 401);
      }
      const challengeId = await checkEmailCode(db, config, user, "SIGN_IN", code);
      if (!challengeId) {
        await protection.accountFailure(c, normalized);
        return c.json({ error: "invalid_code" }, 401);
      }
      const meta = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS);
      let updated;
      try {
        updated = await db.$transaction(async (tx) => {
          if (!(await consumeEmailCode(tx, { challengeId, userId: user.id, purpose: "SIGN_IN" })))
            return null;
          const updatedUser = await tx.user.update({
            where: { id: user.id, status: { not: "DISABLED" } },
            data: { status: "ACTIVE", emailVerifiedAt: new Date() },
            include: { roles: { include: { role: true } } },
          });
          if (user.status === "PENDING") {
            // The first verified sign-in activates the account.
            await notify(tx, accountActivated, {
              recipients: [user.id],
              subject: { type: "user", id: user.id },
              data: { by: "self" },
              dedupeKey: `account.activated:${challengeId}`,
            });
            await notify(tx, userActivated, {
              recipients: await adminRecipients(tx),
              subject: { type: "user", id: user.id },
              actorId: user.id,
              data: { username: user.username, displayName: user.displayName },
              dedupeKey: `membership.user_activated:${challengeId}`,
            });
          }
          const signIn = await prepareSignIn(tx, { userId: user.id, method: "EMAIL", meta });
          await tx.auditEvent.create({
            data: {
              actorId: user.id,
              action: "auth.email",
              targetType: "user",
              targetId: user.id,
              outcome: "success",
            },
          });
          return { user: updatedUser, signIn };
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025")
          return c.json({ error: "invalid_code" }, 401);
        throw error;
      }
      if (!updated) return c.json({ error: "invalid_code" }, 401);
      applySignIn(c, config.PUBLIC_ORIGIN, updated.signIn);
      protection.rememberDevice(c);
      if (updated.signIn.kind === "mfa") return c.json({ mfa: "required" as const }, 202);
      return c.json(
        {
          id: updated.user.id,
          username: updated.user.username,
          email: updated.user.email,
          displayName: updated.user.displayName,
          status: updated.user.status,
          roles: updated.user.mfaRecoveryRequired
            ? []
            : updated.user.roles.map((row) => row.role.key),
          recoveryRequired: updated.user.mfaRecoveryRequired,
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
