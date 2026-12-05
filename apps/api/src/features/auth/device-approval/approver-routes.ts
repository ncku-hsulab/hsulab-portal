import { createRoute, z } from "@hono/zod-openapi";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../../http/contracts.ts";
import {
  isRecentlyVerified,
  json,
  type Authenticated,
  type RouteContext,
} from "../../../http/context.ts";
import { deviceLabel } from "../../../lib/device.ts";
import { createRateLimiter } from "../../../lib/rate-limit.ts";
import type { PushSender } from "../../notifications/web-push.ts";
import { optionsSchema, passkeyResponseSchema } from "../passkey.ts";
import { touchLive, type LiveBus } from "./live.ts";
import { closeRequest, dispatch, expireIfDue } from "./requests.ts";

const PURPOSE = "APPROVE_SIGN_IN";
const purposeFor = (requestId: string) => `${PURPOSE}:${requestId}`;

const requestViewSchema = z
  .object({
    id: z.uuid(),
    /** The new device: "Chrome · macOS". */
    device: z.string(),
    ipAddress: z.string().nullable(),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    /** Three numbers; the one on the new device is among them. */
    choices: z.array(z.int()),
    state: z.enum(["pending", "approved", "denied", "mismatch", "expired", "cancelled"]),
    /** Whether this account has any Passkey; without one the ceremony first creates it here. */
    hasPasskey: z.boolean(),
  })
  .openapi("SignInApprovalRequest");
const numberSchema = z.object({ number: z.int().min(10).max(99) }).openapi("SignInApprovalNumber");
const approveSchema = passkeyResponseSchema
  .extend({ number: z.int().min(10).max(99) })
  .openapi("SignInApprovalAssertion");
const settingSchema = z
  .object({
    /** 用其他裝置核准登入, for the whole account. */
    enabled: z.boolean(),
    /** 這台接收登入請求, for the device making this request. */
    thisDevice: z.boolean(),
  })
  .openapi("DeviceApprovalSetting");
const idParam = z.object({ id: z.uuid() });

/**
 * The approving device's side of 用其他裝置核准登入, and its two settings. A request is shown
 * only to the account's own full sessions that accept requests; approving needs the right
 * number and a Passkey of this account. A wrong number ends the request.
 */
export function registerSignInApprovalRoutes(
  { app, db, config, origin, authenticateRequest }: RouteContext,
  deps: { sendPush: PushSender; live: LiveBus },
): void {
  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
  const optionsPerUser = createRateLimiter(10, 60_000);

  /** A browser session that may approve (not a CLI token, not recovery-only, accepting). */
  async function approver(c: Context): Promise<Authenticated | null> {
    const auth = await authenticateRequest(c);
    if (!auth || auth.via !== "cookie" || auth.recoveryRequired || auth.automation) return null;
    return auth;
  }
  async function accepts(sessionId: string) {
    const session = await db.session.findUnique({
      where: { id: sessionId },
      select: { acceptsSignInRequests: true },
    });
    return session?.acceptsSignInRequests === true;
  }
  async function view(auth: Authenticated, id: string) {
    await expireIfDue(db, deps.live, id).then((pushes) => dispatch(db, deps.sendPush, pushes));
    const request = await db.signInRequest.findFirst({
      where: { id, userId: auth.user.id, reach: { not: "none" } },
    });
    if (!request) return null;
    const passkeys = await db.passkeyCredential.count({ where: { userId: auth.user.id } });
    return {
      request,
      body: {
        id: request.id,
        device: deviceLabel(request.userAgent),
        ipAddress: request.ipAddress,
        createdAt: request.createdAt.toISOString(),
        expiresAt: request.expiresAt.toISOString(),
        choices: request.choices,
        state: request.state.toLowerCase() as "pending",
        hasPasskey: passkeys > 0,
      },
    };
  }
  /** Ends the request as MISMATCH and closes every prompt. */
  async function mismatch(auth: Authenticated, id: string) {
    const pushes = await db.$transaction((tx) =>
      closeRequest(tx, deps.live, id, "MISMATCH", { approverSessionId: auth.sessionId }),
    );
    await dispatch(db, deps.sendPush, pushes ?? []);
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/sign-in-requests",
      description:
        "Open sign-in requests this device may approve. Pages with Portal open poll it until the shared live channel lands; each call also renews this device's presence.",
      responses: {
        200: json(z.object({ requests: z.array(requestViewSchema) })),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      await touchLive(db, auth.sessionId);
      if (!(await accepts(auth.sessionId)) || !auth.user.deviceApprovalSignIn)
        return c.json({ requests: [] }, 200);
      const open = await db.signInRequest.findMany({
        where: {
          userId: auth.user.id,
          state: "PENDING",
          reach: { not: "none" },
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true },
      });
      const requests = [];
      for (const { id } of open) {
        const shown = await view(auth, id);
        if (shown) requests.push(shown.body);
      }
      return c.json({ requests }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/sign-in-requests/{id}",
      request: { params: idParam },
      responses: { 200: json(requestViewSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const shown = await view(auth, c.req.valid("param").id);
      if (!shown) return c.json({ error: "not_found" }, 404);
      return c.json(shown.body, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sign-in-requests/{id}/options",
      description:
        "Passkey options for approving, once the right number was tapped. A wrong number ends the request (`mismatch`).",
      request: { params: idParam, body: json(numberSchema) },
      responses: {
        200: json(optionsSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!(await accepts(auth.sessionId))) return c.json({ error: "not_found" }, 404);
      const { id } = c.req.valid("param");
      const shown = await view(auth, id);
      if (!shown) return c.json({ error: "not_found" }, 404);
      if (shown.request.state !== "PENDING") return c.json({ error: shown.body.state }, 409);
      if (c.req.valid("json").number !== shown.request.number) {
        await mismatch(auth, id);
        return c.json({ error: "mismatch" }, 409);
      }
      if (optionsPerUser(auth.user.id)) return c.json({ error: "rate_limited" }, 429);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        select: { credentialId: true, transports: true },
      });
      if (!credentials.length) return c.json({ error: "no_passkey" }, 404);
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
          purpose: purposeFor(id),
          challenge: options.challenge,
          expiresAt: shown.request.expiresAt,
        },
      });
      return c.json({ challengeId: challenge.id, options }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sign-in-requests/{id}/approve",
      request: { params: idParam, body: json(approveSchema) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!(await accepts(auth.sessionId))) return c.json({ error: "not_found" }, 404);
      const { id } = c.req.valid("param");
      const input = c.req.valid("json");
      const shown = await view(auth, id);
      if (!shown) return c.json({ error: "not_found" }, 404);
      if (shown.request.state !== "PENDING") return c.json({ error: shown.body.state }, 409);
      if (input.number !== shown.request.number) {
        await mismatch(auth, id);
        return c.json({ error: "mismatch" }, 409);
      }
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          userId: auth.user.id,
          purpose: purposeFor(id),
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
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
      const pushes = await db.$transaction(async (tx) => {
        const now = new Date();
        const consumed = await tx.passkeyChallenge.updateMany({
          where: { id: challenge.id, consumedAt: null, expiresAt: { gt: now } },
          data: { consumedAt: now },
        });
        const used = await tx.passkeyCredential.updateMany({
          where: { id: credential.id, counter: credential.counter },
          data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: now },
        });
        if (consumed.count !== 1 || used.count !== 1) return null;
        return closeRequest(tx, deps.live, id, "APPROVED", { approverSessionId: auth.sessionId });
      });
      if (!pushes) return c.json({ error: "closed" }, 409);
      await dispatch(db, deps.sendPush, pushes);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sign-in-requests/{id}/deny",
      request: { params: idParam },
      responses: { 200: json(okSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const auth = await approver(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      if (!(await view(auth, id))) return c.json({ error: "not_found" }, 404);
      const pushes = await db.$transaction((tx) =>
        closeRequest(tx, deps.live, id, "DENIED", { approverSessionId: auth.sessionId }),
      );
      await dispatch(db, deps.sendPush, pushes ?? []);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/security/device-approval",
      responses: { 200: json(settingSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      return c.json(
        { enabled: auth.user.deviceApprovalSignIn, thisDevice: await accepts(auth.sessionId) },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/security/device-approval",
      description: "用其他裝置核准登入 on or off for the account. Needs a recent sign-in.",
      request: { body: json(z.object({ enabled: z.boolean() })) },
      responses: { 200: json(settingSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (auth.via !== "cookie" || !isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" }, 403);
      const { enabled } = c.req.valid("json");
      await db.$transaction([
        db.user.update({ where: { id: auth.user.id }, data: { deviceApprovalSignIn: enabled } }),
        db.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "account.device_approval",
            targetType: "user",
            targetId: auth.user.id,
            outcome: "success",
            detail: { enabled },
          },
        }),
      ]);
      return c.json({ enabled, thisDevice: await accepts(auth.sessionId) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/sessions/current/sign-in-requests",
      description: "這台接收登入請求: whether sign-in requests may come to this device.",
      request: { body: json(z.object({ accepts: z.boolean() })) },
      responses: { 200: json(settingSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth || auth.via !== "cookie") return c.json({ error: "unauthorized" }, 401);
      const { accepts: value } = c.req.valid("json");
      await db.$transaction([
        db.session.update({
          where: { id: auth.sessionId },
          data: { acceptsSignInRequests: value },
        }),
        db.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "session.sign_in_requests",
            targetType: "session",
            targetId: auth.sessionId,
            outcome: "success",
            detail: { accepts: value },
          },
        }),
      ]);
      return c.json({ enabled: auth.user.deviceApprovalSignIn, thisDevice: value }, 200);
    },
  );
}
