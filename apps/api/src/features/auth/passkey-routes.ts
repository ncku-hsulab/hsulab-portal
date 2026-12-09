import { createRoute } from "@hono/zod-openapi";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { setCookie } from "hono/cookie";
import { errorSchema, userSchema } from "../../http/contracts.ts";
import {
  RECOVERY_SESSION_SECONDS,
  sessionCookieName,
  sessionDigest,
  sessionToken,
  SESSION_SECONDS,
  effectiveRoles,
} from "../../lib/security.ts";
import { passkeyCanSign } from "../connect-bridge/device-link.ts";
import { clientInfo } from "../../lib/device.ts";
import { finalizePasskeyLogin } from "./passkey-flow.ts";
import { LIMITS } from "../../lib/api-policy.ts";
import { overLimit, sourceKey } from "../../lib/rate-limit.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { optionsSchema, passkeyAssertionSchema } from "./passkey.ts";
import { checkSessionKey } from "./session-key.ts";

/** Passkey sign-in (WebAuthn assertion). */
export function registerPasskeyLoginRoutes({
  app,
  db,
  config,
  origin,
  protection,
}: RouteContext): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/passkey/options",
      responses: { 200: json(optionsSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      // Limited per visitor address (LIMITS.passkeyOptions), never globally: one address that floods
      // this route cannot stop other people from signing in.
      const source = sourceKey(
        clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress,
      );
      if (await overLimit(db, LIMITS.passkeyOptions, source))
        return c.json({ error: "rate_limited" }, 429);
      const options = await generateAuthenticationOptions({
        rpID,
        userVerification: "required",
        timeout: 60_000,
      });
      const challenge = await db.passkeyChallenge.create({
        data: {
          purpose: "AUTHENTICATE",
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
      path: "/api/v1/auth/passkey/verify",
      description:
        "Signs in with a Passkey. With `sessionKey`, the same assertion also authorizes this browser's session key (hsulab-connect PROTOCOL §12.3.2): the challenge it signs is base64url(SHA-256(the document's bytes)) and the document's `nonce` is the issued challenge. 400 `invalid_session_key` when the document is not canonical, names another challenge, is not issued within 2 minutes of now, outlives 30 days or the session, or has a bad key; 400 `passkey_cannot_sign` when this Passkey cannot sign Connect documents (sign in without `sessionKey`).",
      request: { body: json(passkeyAssertionSchema) },
      responses: { 200: json(userSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          purpose: "AUTHENTICATE",
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      const credential = await db.passkeyCredential.findUnique({
        where: { credentialId: input.credential.id },
        include: { user: { include: { roles: { include: { role: true } } } } },
      });
      if (!challenge || !credential || credential.user.status !== "ACTIVE")
        return c.json({ error: "invalid_credential" }, 401);
      const now = new Date();
      const sessionEnds = new Date(
        now.getTime() +
          (credential.user.mfaRecoveryRequired ? RECOVERY_SESSION_SECONDS : SESSION_SECONDS) * 1000,
      );
      // With a session key, the assertion signs its document; the challenge is its nonce.
      let expectedChallenge = challenge.challenge;
      if (input.sessionKey !== undefined) {
        const checked = checkSessionKey(input.sessionKey, {
          nonce: challenge.challenge,
          now,
          sessionExpiresAt: sessionEnds,
        });
        if (!checked.ok) return c.json({ error: "invalid_session_key" }, 400);
        expectedChallenge = checked.challenge;
      }
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: input.credential as unknown as AuthenticationResponseJSON,
          expectedChallenge,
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
        return c.json({ error: "invalid_credential" }, 401);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 401);
      // Checked after the assertion, so it says nothing about a credential the caller cannot use.
      if (input.sessionKey !== undefined && !passkeyCanSign(new Uint8Array(credential.publicKey)))
        return c.json({ error: "passkey_cannot_sign" }, 400);
      const token = sessionToken();
      const saved = await finalizePasskeyLogin(db, {
        challengeId: challenge.id,
        credentialId: credential.id,
        userId: credential.userId,
        oldCounter: credential.counter,
        newCounter: verification.authenticationInfo.newCounter,
        tokenHash: sessionDigest(token),
        expiresAt: sessionEnds,
        ...clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS),
      });
      if (!saved) return c.json({ error: "invalid_credential" }, 401);
      setCookie(c, sessionCookieName(config.PUBLIC_ORIGIN), token, {
        path: "/",
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "Lax",
        maxAge: SESSION_SECONDS,
      });
      protection.rememberDevice(c);
      const user = credential.user;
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
