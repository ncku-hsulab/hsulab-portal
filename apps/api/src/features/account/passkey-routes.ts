import type { Context } from "hono";
import { parsePasskeyLink, passkeyCanSign } from "../connect-bridge/device-link.ts";
import { memberKeys } from "../connect-bridge/member-keys.ts";
import { createRoute, z } from "@hono/zod-openapi";
import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import {
  errorSchema,
  okSchema,
  passkeyChainLinkResultSchema,
  passkeyChainLinkSchema,
  passkeySchema,
  renamePasskeySchema,
} from "../../http/contracts.ts";
import { finalizePasskeyRegistration } from "../auth/passkey-flow.ts";
import type { RouteContext } from "../../http/context.ts";
import { json, highRiskRefusal, addPasskeyRefusal } from "../../http/context.ts";
import { optionsSchema, passkeyResponseSchema } from "../auth/passkey.ts";
import type { ProviderKey } from "../auth/oauth.ts";
import { removeSignInMethod } from "./remove-sign-in-method.ts";
import { passkeyProvider, storedAaguid } from "./passkey-providers.ts";

const passkeyFields = {
  id: true,
  nickname: true,
  aaguid: true,
  deviceType: true,
  backedUp: true,
  createdAt: true,
  lastUsedAt: true,
  credentialId: true,
  publicKey: true,
} as const;

/** The public view of a stored Passkey; the AAGUID itself stays on the server. */
function passkeyView(credential: {
  id: string;
  nickname: string | null;
  aaguid: string | null;
  deviceType: string;
  backedUp: boolean;
  createdAt: Date;
  lastUsedAt: Date | null;
  credentialId: string;
  publicKey: Uint8Array;
}) {
  return {
    id: credential.id,
    nickname: credential.nickname,
    provider: passkeyProvider(credential.aaguid),
    deviceType: credential.deviceType,
    backedUp: credential.backedUp,
    createdAt: credential.createdAt.toISOString(),
    lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
    credentialId: credential.credentialId,
    publicKey: Buffer.from(credential.publicKey).toString("base64url"),
    canSign: passkeyCanSign(credential.publicKey),
  };
}

/** The signed-in person's Passkeys: list, name, revoke and register. */
export function registerAccountPasskeyRoutes(
  { app, db, config, origin, authenticateRequest }: RouteContext,
  enabledProviders: ProviderKey[],
): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
  const { sign: signWithMemberKey } = memberKeys(config);

  const twoFactorOn = async (userId: string) =>
    (await db.totpCredential.count({ where: { userId, confirmedAt: { not: null } } })) > 0;

  /** The session, when it may add a Passkey now; otherwise the refusal to answer with. */
  async function mayAddPasskey(c: Context) {
    const auth = await authenticateRequest(c, true);
    if (!auth) return { refused: { error: "unauthorized" }, status: 401 as const };
    const refusal = await addPasskeyRefusal(auth, () => twoFactorOn(auth.user.id));
    return refusal ? { refused: { error: refusal }, status: 403 as const } : { auth };
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/passkeys",
      responses: { 200: json(z.array(passkeySchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        orderBy: { createdAt: "desc" },
        select: passkeyFields,
      });
      return c.json(credentials.map(passkeyView), 200);
    },
  );

  // Naming changes no sign-in method, so it needs the owner's session but not a recent one.
  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/me/passkeys/{id}",
      request: { params: z.object({ id: z.uuid() }), body: json(renamePasskeySchema) },
      responses: {
        200: json(passkeySchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      const { nickname } = c.req.valid("json");
      const renamed = await db.$transaction(async (tx) => {
        // The owner check is part of the write: another account's ID matches nothing.
        const changed = await tx.passkeyCredential.updateMany({
          where: { id, userId: auth.user.id },
          data: { nickname },
        });
        if (changed.count !== 1) return null;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "passkey.rename",
            targetType: "passkey",
            targetId: id,
            outcome: "success",
          },
        });
        return tx.passkeyCredential.findUniqueOrThrow({ where: { id }, select: passkeyFields });
      });
      return renamed ? c.json(passkeyView(renamed), 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/{id}/revoke",
      description:
        "Removes a Passkey. 409 `signing_not_stopped`: it is the root of the caller's HsuLab Connect chain and still signs. Stop its signing in Connect first, then repeat the call: Portal learns of it within seconds.",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      {
        const refusal = highRiskRefusal(auth, "general");
        if (refusal) return c.json({ error: refusal }, 403);
      }
      const { id } = c.req.valid("param");
      const result = await removeSignInMethod(
        db,
        auth.user.id,
        { kind: "passkey", id },
        enabledProviders,
        auth.sessionId,
      );
      if (result === "last_sign_in_method") return c.json({ error: result }, 403);
      if (result === "signing_not_stopped") return c.json({ error: result }, 409);
      return result === "removed"
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/options",
      responses: { 200: json(optionsSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const session = await mayAddPasskey(c);
      if (!session.auth) return c.json(session.refused, session.status);
      const { auth } = session;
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
        // ES256 first, then EdDSA: both sign in and can sign for Connect. RS256 stays for older
        // Windows Hello; ML-DSA and other algorithms Connect cannot verify are not offered.
        supportedAlgorithmIDs: [-7, -8, -257],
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
        200: json(passkeySchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const session = await mayAddPasskey(c);
      if (!session.auth) return c.json(session.refused, session.status);
      const { auth } = session;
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
          aaguid: storedAaguid(info.aaguid),
        },
      });
      if (saved === "invalid_challenge") return c.json({ error: saved }, 400);
      if (saved === "passkey_already_registered") return c.json({ error: saved }, 409);
      // The new Passkey, so the page can offer to name it straight away.
      return c.json(passkeyView(saved), 200);
    },
  );

  // A member's own Passkey joins the member's device chain without another device (Connect
  // PROTOCOL.md 12.36). Whoever may add a Passkey may do this: it is the second half of adding one.
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/{id}/chain-link",
      description:
        "Signs the device link that adds this Passkey to the caller's own HsuLab Connect chain, with Portal's member key. `payload` is the link Connect drafted (base64url of its canonical bytes); it must name the caller, add exactly this Passkey and do nothing else. Send the signature to Connect in the link's envelope. 503 `member_key_not_configured`: a device that already signs has to approve the Passkey.",
      request: { params: z.object({ id: z.uuid() }), body: json(passkeyChainLinkSchema) },
      responses: {
        200: json(passkeyChainLinkResultSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      // First, so nobody verifies again for something Portal cannot do.
      if (!signWithMemberKey) return c.json({ error: "member_key_not_configured" }, 503);
      const session = await mayAddPasskey(c);
      if (!session.auth) return c.json(session.refused, session.status);
      const userId = session.auth.user.id;
      const { id } = c.req.valid("param");
      const passkey = await db.passkeyCredential.findFirst({
        where: { id, userId },
        select: { publicKey: true },
      });
      if (!passkey) return c.json({ error: "not_found" }, 404);
      const { payload } = c.req.valid("json");
      const link = parsePasskeyLink(payload, { userId, passkey: passkey.publicKey });
      if (!link) return c.json({ error: "invalid_chain_link" }, 400);
      const signature = signWithMemberKey(link.bytes);
      await db.auditEvent.create({
        data: {
          actorId: userId,
          action: "passkey.chain_link",
          targetType: "passkey",
          targetId: id,
          outcome: "success",
          detail: {
            keyId: link.document.newKey.keyId,
            chainSeq: link.document.chainSeq,
            memberKeyId: signature.keyId,
          },
        },
      });
      return c.json({ signature }, 200);
    },
  );
}
