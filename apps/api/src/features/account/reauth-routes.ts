import { createRoute } from "@hono/zod-openapi";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import type { Prisma } from "../../generated/prisma/client.ts";
import {
  errorSchema,
  okSchema,
  reauthEmailSchema,
  reauthResultSchema,
  reauthStatusSchema,
} from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { mfaKey } from "../../lib/mfa.ts";
import { isRecentSignIn, RECENT_SIGN_IN_MS, sessionCookieName } from "../../lib/security.ts";
import { checkEmailCode, issueEmailCode } from "../auth/email-code.ts";
import { optionsSchema, passkeyResponseSchema } from "../auth/passkey.ts";
import { consumeSecondFactor } from "../auth/second-factor.ts";

const REAUTH_PURPOSE = "REAUTHENTICATE";
const CHALLENGES_PER_MINUTE = 10;

/** Thrown inside a transaction to roll back factor use when the session itself has ended. */
class SessionEnded extends Error {}

/**
 * Re-verification for actions that need a recent sign-in (adding or removing sign-in
 * methods). The person proves it is still the same account with a method that also signs
 * them in — a Passkey of this account, or an email code plus the authenticator when one is
 * enrolled — and only then is the current session's verification time renewed. It never
 * creates a session, switches account or extends the 30-day session lifetime.
 */
export function registerReauthRoutes({
  app,
  db,
  config,
  mailer,
  origin,
  authenticate,
}: RouteContext): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
  const key = mfaKey(config.MFA_ENCRYPTION_KEY);
  const signedIn = (c: Context) =>
    authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));

  /** Renews this session's verification time; the caller's transaction rolls back if gone. */
  async function renew(
    tx: Prisma.TransactionClient,
    auth: Authenticated,
    detail: Record<string, string>,
  ): Promise<Date> {
    const now = new Date();
    const renewed = await tx.session.updateMany({
      where: {
        id: auth.sessionId,
        userId: auth.user.id,
        revokedAt: null,
        expiresAt: { gt: now },
        user: { status: "ACTIVE" },
      },
      data: { verifiedAt: now },
    });
    if (renewed.count !== 1) throw new SessionEnded();
    await tx.auditEvent.create({
      data: {
        actorId: auth.user.id,
        action: "auth.reauth",
        targetType: "session",
        targetId: auth.sessionId,
        outcome: "success",
        detail,
      },
    });
    return now;
  }

  const result = (auth: Authenticated, verifiedAt: Date) => ({
    userId: auth.user.id,
    recentUntil: new Date(verifiedAt.getTime() + RECENT_SIGN_IN_MS).toISOString(),
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/reauth",
      responses: { 200: json(reauthStatusSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const [passkeys, totp] = await Promise.all([
        db.passkeyCredential.count({ where: { userId: auth.user.id } }),
        db.totpCredential.findUnique({ where: { userId: auth.user.id } }),
      ]);
      return c.json(
        {
          recentUntil: isRecentSignIn(auth.verifiedAt)
            ? new Date(auth.verifiedAt.getTime() + RECENT_SIGN_IN_MS).toISOString()
            : null,
          passkey: passkeys > 0,
          email: auth.user.email,
          mfa: Boolean(totp?.confirmedAt),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/reauth/passkey/options",
      responses: {
        200: json(optionsSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        select: { credentialId: true, transports: true },
      });
      if (credentials.length === 0) return c.json({ error: "not_found" }, 404);
      const recent = await db.passkeyChallenge.count({
        where: {
          userId: auth.user.id,
          purpose: REAUTH_PURPOSE,
          createdAt: { gt: new Date(Date.now() - 60_000) },
        },
      });
      if (recent >= CHALLENGES_PER_MINUTE) return c.json({ error: "rate_limited" }, 429);
      // Only this account's own Passkeys are offered, so the browser cannot pick another one.
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
        timeout: 60_000,
        allowCredentials: credentials.map((credential) => ({
          id: credential.credentialId,
          transports: credential.transports,
        })),
      });
      const challenge = await db.passkeyChallenge.create({
        data: {
          userId: auth.user.id,
          purpose: REAUTH_PURPOSE,
          challenge: options.challenge,
          expiresAt: new Date(Date.now() + 120_000),
        },
      });
      return c.json({ challengeId: challenge.id, options }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/reauth/passkey/verify",
      request: { body: json(passkeyResponseSchema) },
      responses: {
        200: json(reauthResultSchema),
        400: json(errorSchema),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          userId: auth.user.id,
          purpose: REAUTH_PURPOSE,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      // A Passkey of another account never re-verifies this one, even if it is valid.
      const credential = await db.passkeyCredential.findFirst({
        where: { credentialId: input.credential.id, userId: auth.user.id },
      });
      if (!challenge || !credential) return c.json({ error: "invalid_credential" }, 400);
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: input.credential as unknown as AuthenticationResponseJSON,
          expectedChallenge: challenge.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            id: credential.credentialId,
            publicKey: new Uint8Array(credential.publicKey),
            counter: credential.counter,
            transports: credential.transports,
          },
        });
      } catch {
        return c.json({ error: "invalid_credential" }, 400);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 400);
      const stale = new Error("stale_passkey_credential");
      try {
        const verifiedAt = await db.$transaction(async (tx) => {
          const now = new Date();
          const consumed = await tx.passkeyChallenge.updateMany({
            where: {
              id: challenge.id,
              userId: auth.user.id,
              purpose: REAUTH_PURPOSE,
              consumedAt: null,
              expiresAt: { gt: now },
            },
            data: { consumedAt: now },
          });
          if (consumed.count !== 1) throw stale;
          const used = await tx.passkeyCredential.updateMany({
            where: { id: credential.id, userId: auth.user.id, counter: credential.counter },
            data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: now },
          });
          if (used.count !== 1) throw stale;
          return renew(tx, auth, { factor: "passkey" });
        });
        return c.json(result(auth, verifiedAt), 200);
      } catch (error) {
        if (error === stale) return c.json({ error: "invalid_credential" }, 400);
        if (error instanceof SessionEnded) return c.json({ error: "unauthorized" }, 401);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/reauth/email/start",
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        429: json(errorSchema),
        502: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      // The code goes only to this account's own address, never to one the request names.
      const sent = await issueEmailCode(db, config, mailer, auth.user);
      if (sent === "limited") return c.json({ error: "rate_limited" }, 429);
      if (sent === "failed") return c.json({ error: "delivery_failed" }, 502);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/reauth/email/verify",
      request: { body: json(reauthEmailSchema) },
      responses: {
        200: json(reauthResultSchema),
        400: json(errorSchema),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const input = c.req.valid("json");
      const totp = await db.totpCredential.findUnique({ where: { userId: auth.user.id } });
      const needsSecondFactor = Boolean(totp?.confirmedAt);
      // Same rule as signing in with email: with an authenticator, the code alone is not enough.
      if (needsSecondFactor && input.totpCode === undefined && input.recoveryCode === undefined)
        return c.json({ error: "mfa_required" }, 400);
      const challengeId = await checkEmailCode(db, config, auth.user.id, input.code);
      if (!challengeId) return c.json({ error: "invalid_code" }, 400);
      const wrongSecondFactor = new Error("invalid_mfa_code");
      const codeGone = new Error("invalid_code");
      try {
        const verifiedAt = await db.$transaction(async (tx) => {
          const now = new Date();
          let second: string | null = null;
          if (needsSecondFactor) {
            second = await consumeSecondFactor(tx, {
              userId: auth.user.id,
              key,
              otpSecret: config.OTP_SECRET,
              code: input.totpCode,
              recoveryCode: input.recoveryCode,
              now,
            });
            if (!second) throw wrongSecondFactor;
          }
          const consumed = await tx.emailChallenge.updateMany({
            where: { id: challengeId, consumedAt: null, expiresAt: { gt: now } },
            data: { consumedAt: now },
          });
          if (consumed.count !== 1) throw codeGone;
          return renew(tx, auth, second ? { factor: "email", second } : { factor: "email" });
        });
        return c.json(result(auth, verifiedAt), 200);
      } catch (error) {
        // The email code stays usable (its attempts are counted) so only the second code is retried.
        if (error === wrongSecondFactor) return c.json({ error: "invalid_mfa_code" }, 400);
        if (error === codeGone) return c.json({ error: "invalid_code" }, 400);
        if (error instanceof SessionEnded) return c.json({ error: "unauthorized" }, 401);
        throw error;
      }
    },
  );
}
