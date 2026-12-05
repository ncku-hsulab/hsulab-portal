import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { errorSchema, okSchema, startEmailSchema, userSchema } from "../../../http/contracts.ts";
import { json, type RouteContext } from "../../../http/context.ts";
import { clientInfo, deviceLabel } from "../../../lib/device.ts";
import { LIMITS } from "../../../lib/api-policy.ts";
import { overLimit, sourceKey } from "../../../lib/rate-limit.ts";
import { challengeRequired } from "../../sign-in-protection/protection.ts";
import { equalHex, normalizedIdentity, sessionDigest } from "../../../lib/security.ts";
import { newSignIn } from "../../notifications/catalog.ts";
import { notify } from "../../notifications/notify.ts";
import type { PushSender } from "../../notifications/web-push.ts";
import { issueEmailCode } from "../email-code.ts";
import { applySignIn, createSession } from "../sign-in.ts";
import {
  REQUEST_MS,
  closeRequest,
  dispatch,
  expireIfDue,
  nonceDigest,
  startRequest,
} from "./requests.ts";

/** Every start answers no sooner than this, so a lookup or a push cannot show in the timing. */
const START_FLOOR_MS = 450;
const MAX_WAIT_SECONDS = 25;

const startedSchema = z
  .object({ requestId: z.uuid(), number: z.int().min(10).max(99), expiresAt: z.iso.datetime() })
  .openapi("SignInStarted");
const requestStateSchema = z
  .object({
    state: z.enum(["pending", "approved", "denied", "mismatch", "expired", "cancelled"]),
    /** Only with `approved`: the session cookie is set and this is the signed-in person. */
    user: userSchema.optional(),
  })
  .openapi("SignInRequestState");
const idParam = z.object({ id: z.uuid() });
const waitQuery = z.object({
  wait: z.coerce.number().int().min(0).max(MAX_WAIT_SECONDS).optional(),
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The new device's side of 用其他裝置核准登入. `start` answers the same for every identity
 * (a request, a number, the browser-binding cookie); the waiting screen also takes the email
 * code, so an account without eligible devices or an unknown one looks exactly the same.
 */
export function registerSignInRequestRoutes(
  { app, db, config, mailer, protection }: RouteContext,
  deps: { sendPush: PushSender },
): void {
  const startsPerSource = LIMITS.signInApprovalStart;
  const pollsPerSource = LIMITS.signInApprovalPoll;
  const mailsPerSource = LIMITS.signInApprovalMail;
  const source = (c: Context) =>
    sourceKey(clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress);
  const secure = config.PUBLIC_ORIGIN.startsWith("https:");
  const cookieName = secure ? "__Secure-hsulab_signin" : "hsulab_signin";
  const cookiePath = "/api/v1/auth/sign-in";

  /** The request, when this browser started it (its cookie carries the nonce). */
  async function ownRequest(c: Context, id: string) {
    const nonce = getCookie(c, cookieName);
    if (!nonce) return null;
    const request = await db.signInRequest.findUnique({ where: { id } });
    if (!request || !equalHex(request.nonceHash, nonceDigest(nonce))) return null;
    return request;
  }

  /** Background work after the answer: pushes and the email code never delay it. */
  function later(work: Promise<unknown>) {
    work.catch(() => process.stderr.write("Sign-in approval follow-up failed.\n"));
  }

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/sign-in/start",
      description:
        "Starts a sign-in for any identity. The answer never says whether the account exists: recent devices are asked to approve, or the email code is sent, or (unknown identity) nothing happens. With Turnstile on, send the token in `X-HsuLab-Challenge` (403 `challenge_required` without one).",
      request: { body: json(startEmailSchema) },
      responses: {
        200: json(startedSchema),
        400: json(errorSchema),
        403: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const began = Date.now();
      if (await overLimit(db, startsPerSource, source(c)))
        return c.json({ error: "rate_limited" }, 429);
      // The one human check of the flow (Turnstile, `X-HsuLab-Challenge`), before any lookup,
      // so it says nothing about the account. Passing it covers 改寄驗證碼 too (10 min).
      const verdict = await protection.requireHumanCheck(c, "sign_in");
      if (!verdict.ok && verdict.reason === "challenge") return challengeRequired(c);
      const identity = normalizedIdentity(c.req.valid("json").identity);
      const meta = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS);
      // Blocked (this address, or the account after too many tries): the same answer as any
      // start, a decoy that only expires; no device is asked and no code is sent.
      const blocked = !verdict.ok || (await protection.accountBlocked(identity)) !== null;
      const user = blocked
        ? null
        : await db.user.findFirst({
            where: {
              OR: [{ username: identity }, { email: identity }],
              status: { not: "DISABLED" },
            },
            select: { id: true, status: true, deviceApprovalSignIn: true },
          });
      const started = await db.$transaction((tx) => startRequest(tx, { user, meta }));
      const { pushes, mailTo } = started.after;
      later(dispatch(db, deps.sendPush, pushes));
      if (mailTo) later(issueEmailCode(db, config, mailer, mailTo, "SIGN_IN"));
      setCookie(c, cookieName, started.nonce, {
        path: cookiePath,
        httpOnly: true,
        secure,
        sameSite: "Strict",
        maxAge: Math.ceil(REQUEST_MS / 1000) + 60,
      });
      await sleep(Math.max(0, START_FLOOR_MS - (Date.now() - began)));
      return c.json(
        {
          requestId: started.id,
          number: started.number,
          expiresAt: started.expiresAt.toISOString(),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/auth/sign-in/requests/{id}",
      description:
        "The request's state for the browser that started it, waiting up to `wait` seconds (default 25) for a change. `approved` signs this browser in (once).",
      request: { params: idParam, query: waitQuery },
      responses: {
        200: json(requestStateSchema),
        404: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      if (await overLimit(db, pollsPerSource, source(c)))
        return c.json({ error: "rate_limited" }, 429);
      const { id } = c.req.valid("param");
      const deadline = Date.now() + (c.req.valid("query").wait ?? MAX_WAIT_SECONDS) * 1000;
      let request = await ownRequest(c, id);
      if (!request) return c.json({ error: "not_found" }, 404);
      while (
        request.state === "PENDING" &&
        request.expiresAt > new Date() &&
        Date.now() < deadline
      ) {
        await sleep(Math.min(1000, Math.max(0, deadline - Date.now())));
        request = (await db.signInRequest.findUnique({ where: { id } })) ?? request;
      }
      if (request.state === "PENDING" && request.expiresAt <= new Date()) {
        later(expireIfDue(db, id).then((pushes) => dispatch(db, deps.sendPush, pushes)));
        return c.json({ state: "expired" as const }, 200);
      }
      if (request.state !== "APPROVED")
        return c.json({ state: request.state.toLowerCase() as "pending" }, 200);
      if (request.consumedAt || !request.userId) return c.json({ error: "not_found" }, 404);

      const meta = clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS);
      const userId = request.userId;
      const signedIn = await db.$transaction(async (tx) => {
        const consumed = await tx.signInRequest.updateMany({
          where: { id, state: "APPROVED", consumedAt: null },
          data: { consumedAt: new Date() },
        });
        if (consumed.count !== 1) return null;
        const approver = request!.approverSessionId
          ? await tx.session.findUnique({
              where: { id: request!.approverSessionId },
              select: { userAgent: true },
            })
          : null;
        // The approver confirmed with a Passkey on a signed-in device: no authenticator step.
        const token = await createSession(tx, { userId, method: "DEVICE", meta });
        const session = await tx.session.findUniqueOrThrow({
          where: { tokenHash: sessionDigest(token) },
          select: { id: true },
        });
        const approvedBy = deviceLabel(approver?.userAgent ?? null).slice(0, 120);
        await tx.session.update({ where: { id: session.id }, data: { approvedBy } });
        // Every approved sign-in is announced (the new-device notice may already have; the
        // dedupe key makes this a no-op then).
        await notify(tx, newSignIn, {
          recipients: [userId],
          subject: { type: "session", id: session.id },
          data: {
            device: deviceLabel(meta.userAgent).slice(0, 120) || "未知裝置",
            method: "DEVICE",
            ipAddress: meta.ipAddress,
            at: new Date().toISOString(),
          },
          dedupeKey: `security.new_sign_in:${session.id}`,
        });
        await tx.auditEvent.create({
          data: {
            actorId: userId,
            action: "auth.device_approval.sign_in",
            targetType: "session",
            targetId: session.id,
            outcome: "success",
            detail: { requestId: id, approvedBy },
          },
        });
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          include: { roles: { include: { role: true } } },
        });
        return { token, user };
      });
      if (!signedIn) return c.json({ error: "not_found" }, 404);
      applySignIn(c, config.PUBLIC_ORIGIN, { kind: "session", token: signedIn.token });
      protection.rememberDevice(c);
      const user = signedIn.user;
      return c.json(
        {
          state: "approved" as const,
          user: {
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            roles: user.mfaRecoveryRequired ? [] : user.roles.map((row) => row.role.key),
            recoveryRequired: user.mfaRecoveryRequired,
          },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/sign-in/requests/{id}/email",
      description:
        "改寄驗證碼: stops asking the devices and mails the code instead. The same answer for every identity.",
      request: { params: idParam },
      responses: { 200: json(okSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const began = Date.now();
      if (await overLimit(db, mailsPerSource, source(c)))
        return c.json({ error: "rate_limited" }, 429);
      const { id } = c.req.valid("param");
      const request = await ownRequest(c, id);
      if (request?.userId) {
        const userId = request.userId;
        const pushes =
          request.state === "PENDING"
            ? await db.$transaction((tx) => closeRequest(tx, id, "CANCELLED"))
            : null;
        later(dispatch(db, deps.sendPush, pushes ?? []));
        later(issueEmailCode(db, config, mailer, userId, "SIGN_IN"));
      }
      await sleep(Math.max(0, START_FLOOR_MS - (Date.now() - began)));
      return c.json({ ok: true as const }, 200);
    },
  );
}
