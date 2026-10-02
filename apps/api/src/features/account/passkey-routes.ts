import { createRoute, z } from "@hono/zod-openapi";
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { getCookie } from "hono/cookie";
import { errorSchema, okSchema, passkeySchema } from "../../http/contracts.ts";
import { isRecentSignIn, sessionCookieName } from "../../lib/security.ts";
import { finalizePasskeyRegistration } from "../auth/passkey-flow.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { optionsSchema, passkeyResponseSchema } from "../auth/passkey.ts";

/** The signed-in person's Passkeys: list, revoke and register. */
export function registerAccountPasskeyRoutes({
  app,
  db,
  config,
  origin,
  authenticate,
}: RouteContext): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/passkeys",
      responses: { 200: json(z.array(passkeySchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, deviceType: true, backedUp: true, createdAt: true, lastUsedAt: true },
      });
      return c.json(
        credentials.map((credential) => ({
          ...credential,
          createdAt: credential.createdAt.toISOString(),
          lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
        })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/{id}/revoke",
      request: { params: z.object({ id: z.uuid() }) },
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
      if (!isRecentSignIn(auth.verifiedAt)) return c.json({ error: "recent_login_required" }, 403);
      const { id } = c.req.valid("param");
      const removed = await db.$transaction(async (tx) => {
        const result = await tx.passkeyCredential.deleteMany({
          where: { id, userId: auth.user.id },
        });
        if (result.count !== 1) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "passkey.revoke",
            targetType: "passkey",
            targetId: id,
            outcome: "success",
          },
        });
        return true;
      });
      return removed ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/options",
      responses: { 200: json(optionsSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!isRecentSignIn(auth.verifiedAt)) return c.json({ error: "recent_login_required" }, 403);
      const credentials = await db.passkeyCredential.findMany({ where: { userId: auth.user.id } });
      const options = await generateRegistrationOptions({
        rpName: "HsuLab",
        rpID,
        userName: auth.user.username,
        userDisplayName: auth.user.displayName,
        userID: Buffer.from(auth.user.id),
        attestationType: "none",
        timeout: 60_000,
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        excludeCredentials: credentials.map((credential) => ({
          id: credential.credentialId,
          transports: credential.transports,
        })),
      });
      const challenge = await db.passkeyChallenge.create({
        data: {
          userId: auth.user.id,
          purpose: "REGISTER",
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
      path: "/api/v1/me/passkeys/verify",
      request: { body: json(passkeyResponseSchema) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!isRecentSignIn(auth.verifiedAt)) return c.json({ error: "recent_login_required" }, 403);
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          userId: auth.user.id,
          purpose: "REGISTER",
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (!challenge) return c.json({ error: "invalid_challenge" }, 400);
      let verification;
      try {
        if (!input.credential.response.attestationObject)
          return c.json({ error: "invalid_credential" }, 400);
        verification = await verifyRegistrationResponse({
          response: input.credential as unknown as RegistrationResponseJSON,
          expectedChallenge: challenge.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        return c.json({ error: "invalid_credential" }, 400);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 400);
      const info = verification.registrationInfo;
      const saved = await finalizePasskeyRegistration(db, {
        challengeId: challenge.id,
        sessionId: auth.sessionId,
        userId: auth.user.id,
        credential: {
          id: info.credential.id,
          publicKey: new Uint8Array(info.credential.publicKey),
          counter: info.credential.counter,
          transports: input.credential.response.transports ?? [],
          deviceType: info.credentialDeviceType,
          backedUp: info.credentialBackedUp,
        },
      });
      if (!saved) return c.json({ error: "invalid_challenge" }, 400);
      return c.json({ ok: true as const }, 200);
    },
  );
}
