import { createRoute } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import {
  errorSchema,
  mfaStatusSchema,
  okSchema,
  recoveryCodesSchema,
  totpCodeSchema,
  totpSetupSchema,
} from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import {
  decryptSecret,
  encryptSecret,
  mfaKey,
  newRecoveryCodes,
  newTotpSecret,
  recoveryCodeHash,
  totpStep,
  totpUri,
} from "../../lib/mfa.ts";
import { sessionCookieName } from "../../lib/security.ts";

/** Same rule as Passkeys and linking: changing sign-in methods needs a recent sign-in. */
const RECENT_MS = 300_000;

/** The signed-in person's authenticator (TOTP) and recovery codes. */
export function registerAccountMfaRoutes({ app, db, config, authenticate }: RouteContext): void {
  const key = mfaKey(config.MFA_ENCRYPTION_KEY);

  async function signedIn(c: Context, recent: boolean) {
    const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
    if (!auth) return { error: "unauthorized", status: 401 } as const;
    if (recent && Date.now() - auth.verifiedAt.getTime() > RECENT_MS)
      return { error: "recent_login_required", status: 403 } as const;
    return { auth };
  }

  /** Replaces the account's recovery codes and returns the new plain codes, shown once. */
  async function issueRecoveryCodes(tx: Prisma.TransactionClient, userId: string) {
    const codes = newRecoveryCodes();
    await tx.recoveryCode.deleteMany({ where: { userId } });
    await tx.recoveryCode.createMany({
      data: codes.map((code) => ({ userId, codeHash: recoveryCodeHash(config.OTP_SECRET, code) })),
    });
    return codes;
  }

  const audit = (tx: Prisma.TransactionClient, auth: Authenticated, action: string) =>
    tx.auditEvent.create({
      data: {
        actorId: auth.user.id,
        action,
        targetType: "user",
        targetId: auth.user.id,
        outcome: "success",
      },
    });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/mfa",
      responses: { 200: json(mfaStatusSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if (!("auth" in result)) return c.json({ error: result.error }, 401);
      const userId = result.auth.user.id;
      const [totp, remaining] = await Promise.all([
        db.totpCredential.findUnique({ where: { userId } }),
        db.recoveryCode.count({ where: { userId, usedAt: null } }),
      ]);
      return c.json(
        {
          available: key !== null,
          totpEnabled: Boolean(totp?.confirmedAt),
          confirmedAt: totp?.confirmedAt?.toISOString() ?? null,
          recoveryCodesRemaining: totp?.confirmedAt ? remaining : 0,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/mfa/totp/setup",
      responses: {
        200: json(totpSetupSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!key) return c.json({ error: "mfa_not_configured" }, 503);
      const result = await signedIn(c, true);
      if (!("auth" in result))
        return result.status === 401
          ? c.json({ error: result.error }, 401)
          : c.json({ error: result.error }, 403);
      const { user } = result.auth;
      const existing = await db.totpCredential.findUnique({ where: { userId: user.id } });
      if (existing?.confirmedAt) return c.json({ error: "already_enabled" }, 409);
      // A new, unconfirmed seed each time setup starts; nothing changes until it is confirmed.
      const secret = newTotpSecret();
      const secretCiphertext = encryptSecret(key, secret);
      await db.totpCredential.upsert({
        where: { userId: user.id },
        create: { userId: user.id, secretCiphertext },
        update: { secretCiphertext, confirmedAt: null, lastUsedStep: null },
      });
      return c.json({ secret, uri: totpUri(secret, user.username) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/mfa/totp/confirm",
      request: { body: json(totpCodeSchema) },
      responses: {
        200: json(recoveryCodesSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      if (!key) return c.json({ error: "mfa_not_configured" }, 503);
      const result = await signedIn(c, true);
      if (!("auth" in result))
        return result.status === 401
          ? c.json({ error: result.error }, 401)
          : c.json({ error: result.error }, 403);
      const { auth } = result;
      const totp = await db.totpCredential.findUnique({ where: { userId: auth.user.id } });
      if (!totp || totp.confirmedAt) return c.json({ error: "setup_not_started" }, 400);
      const step = totpStep(
        decryptSecret(key, totp.secretCiphertext),
        c.req.valid("json").code,
        null,
      );
      if (step === null) return c.json({ error: "invalid_code" }, 400);
      const codes = await db.$transaction(async (tx) => {
        const confirmed = await tx.totpCredential.updateMany({
          where: {
            userId: auth.user.id,
            confirmedAt: null,
            secretCiphertext: totp.secretCiphertext,
          },
          data: { confirmedAt: new Date(), lastUsedStep: step },
        });
        if (confirmed.count !== 1) return null;
        await audit(tx, auth, "mfa.totp.enable");
        return issueRecoveryCodes(tx, auth.user.id);
      });
      return codes ? c.json({ codes }, 200) : c.json({ error: "setup_not_started" }, 400);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/mfa/totp/disable",
      responses: { 200: json(okSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if (!("auth" in result))
        return result.status === 401
          ? c.json({ error: result.error }, 401)
          : c.json({ error: result.error }, 403);
      const { auth } = result;
      await db.$transaction(async (tx) => {
        await tx.totpCredential.deleteMany({ where: { userId: auth.user.id } });
        await tx.recoveryCode.deleteMany({ where: { userId: auth.user.id } });
        await tx.mfaChallenge.deleteMany({ where: { userId: auth.user.id } });
        await audit(tx, auth, "mfa.totp.disable");
      });
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/mfa/recovery-codes",
      responses: {
        200: json(recoveryCodesSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if (!("auth" in result))
        return result.status === 401
          ? c.json({ error: result.error }, 401)
          : c.json({ error: result.error }, 403);
      const { auth } = result;
      const totp = await db.totpCredential.findUnique({ where: { userId: auth.user.id } });
      if (!totp?.confirmedAt) return c.json({ error: "mfa_not_enabled" }, 409);
      const codes = await db.$transaction(async (tx) => {
        await audit(tx, auth, "mfa.recovery_codes.regenerate");
        return issueRecoveryCodes(tx, auth.user.id);
      });
      return c.json({ codes }, 200);
    },
  );
}
