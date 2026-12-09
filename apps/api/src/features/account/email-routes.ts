import { createRoute, z } from "@hono/zod-openapi";
import { LIMITS } from "../../lib/api-policy.ts";
import type { Context } from "hono";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext, highRiskRefusal } from "../../http/context.ts";
import { clientInfo } from "../../lib/device.ts";
import { hasAdminRole, normalizedIdentity } from "../../lib/security.ts";
import { overLimit } from "../../lib/rate-limit.ts";
import {
  applyEmailChange,
  changeForLink,
  checkSelfCode,
  pendingAdminChange,
  pendingSelfChange,
  startEmailChange,
  type StartResult,
} from "./email-change.ts";

const newEmailSchema = z
  .object({ email: z.email().max(254) })
  .strict()
  .openapi("EmailChangeRequest");
const pendingSchema = z
  .object({
    pending: z
      .object({
        /** The address waiting for confirmation. */
        email: z.string(),
        expiresAt: z.iso.datetime(),
      })
      .nullable(),
  })
  .openapi("EmailChangePending");
const startedSchema = z
  .object({ email: z.string(), expiresAt: z.iso.datetime() })
  .openapi("EmailChangeStarted");
const changedSchema = z.object({ email: z.string() }).openapi("EmailChanged");
const linkSchema = z
  .object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
  .strict()
  .openapi("EmailChangeLink");
const linkPreviewSchema = z
  .object({ username: z.string(), email: z.string(), expiresAt: z.iso.datetime() })
  .openapi("EmailChangeLinkPreview");

const startErrors = {
  400: json(errorSchema),
  401: json(errorSchema),
  403: json(errorSchema),
  404: json(errorSchema),
  409: json(errorSchema),
  429: json(errorSchema),
  502: json(errorSchema),
};

/**
 * Email change: the owner on 我的帳號 (re-verification, then a code to the new address) and
 * an administrator for someone else (a link to the new address, confirmed by POST from the
 * page it opens; opening the link changes nothing).
 */
export function registerEmailRoutes({
  app,
  db,
  config,
  mailer,
  authenticateRequest,
}: RouteContext): void {
  const signedIn = (c: Context) => authenticateRequest(c);
  // The link token is the credential; this bounds guessing per address and overall.
  const linkPerClient = LIMITS.emailLink;
  const linkOverall = LIMITS.emailLinkAll;
  const linkLimited = async (c: Context) =>
    (await overLimit(db, linkOverall, "all")) ||
    (await overLimit(
      db,
      linkPerClient,
      clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress ?? "direct",
    ));

  function startReply(c: Context, result: StartResult) {
    switch (result.kind) {
      case "sent":
        return c.json({ email: result.email, expiresAt: result.expiresAt.toISOString() }, 200);
      case "unchanged":
        return c.json({ error: "email_unchanged" }, 400);
      case "in_use":
        return c.json({ error: "email_in_use" }, 409);
      case "limited":
        return c.json({ error: "rate_limited" }, 429);
      case "not_found":
        return c.json({ error: "not_found" }, 404);
      case "failed":
        return c.json({ error: "delivery_failed" }, 502);
    }
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/email",
      responses: { 200: json(pendingSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const pending = await pendingSelfChange(db, auth.user.id, auth.sessionId);
      return c.json(
        {
          pending: pending && {
            email: pending.newEmail,
            expiresAt: pending.expiresAt.toISOString(),
          },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/email",
      description:
        "Needs a recent sign-in. Sends a code to the new address; nothing changes until it is verified.",
      request: { body: json(newEmailSchema) },
      responses: { 200: json(startedSchema), ...startErrors },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      {
        const refusal = highRiskRefusal(auth, "general");
        if (refusal) return c.json({ error: refusal }, 403);
      }
      const result = await startEmailChange(db, config, mailer, {
        userId: auth.user.id,
        newEmail: normalizedIdentity(c.req.valid("json").email),
        kind: "SELF",
        actorId: auth.user.id,
        sessionId: auth.sessionId,
      });
      return startReply(c, result);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/email/verify",
      request: {
        body: json(z.object({ code: z.string().regex(/^\d{8}$/) }).strict()),
      },
      responses: {
        200: json(changedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const change = await checkSelfCode(
        db,
        config,
        auth.user.id,
        auth.sessionId,
        c.req.valid("json").code,
      );
      if (!change) return c.json({ error: "invalid_code" }, 400);
      const result = await applyEmailChange(db, mailer, change, auth.user.id, auth.sessionId);
      if (result === "in_use") return c.json({ error: "email_in_use" }, 409);
      if (result === "gone") return c.json({ error: "invalid_code" }, 400);
      return c.json({ email: change.newEmail }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}/email",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(pendingSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const pending = await pendingAdminChange(db, c.req.valid("param").id);
      return c.json(
        {
          pending: pending && {
            email: pending.newEmail,
            expiresAt: pending.expiresAt.toISOString(),
          },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users/{id}/email",
      description:
        "Administrators, with a recent sign-in. Mails a confirmation link to the new address; the change applies only when the recipient confirms.",
      request: { params: z.object({ id: z.uuid() }), body: json(newEmailSchema) },
      responses: { 200: json(startedSchema), ...startErrors },
    }),
    async (c) => {
      const auth = await signedIn(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      {
        const refusal = highRiskRefusal(auth, "general");
        if (refusal) return c.json({ error: refusal }, 403);
      }
      const result = await startEmailChange(db, config, mailer, {
        userId: c.req.valid("param").id,
        newEmail: normalizedIdentity(c.req.valid("json").email),
        kind: "ADMIN",
        actorId: auth.user.id,
      });
      return startReply(c, result);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/email-change/preview",
      description:
        "What a confirmation link would change. Reads only; the token is the credential and cookies are not needed.",
      request: { body: json(linkSchema) },
      responses: {
        200: json(linkPreviewSchema),
        400: json(errorSchema),
        410: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      if (await linkLimited(c)) return c.json({ error: "rate_limited" }, 429);
      const change = await changeForLink(db, c.req.valid("json").token);
      if (!change) return c.json({ error: "gone" }, 410);
      return c.json(
        {
          username: change.user.username,
          email: change.newEmail,
          expiresAt: change.expiresAt.toISOString(),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/email-change/confirm",
      description: "Applies an administrator's email change with its one-time link token.",
      request: { body: json(linkSchema) },
      responses: {
        200: json(changedSchema),
        400: json(errorSchema),
        409: json(errorSchema),
        410: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      if (await linkLimited(c)) return c.json({ error: "rate_limited" }, 429);
      const change = await changeForLink(db, c.req.valid("json").token);
      if (!change) return c.json({ error: "gone" }, 410);
      const result = await applyEmailChange(db, mailer, change, null, null);
      if (result === "in_use") return c.json({ error: "email_in_use" }, 409);
      if (result === "gone") return c.json({ error: "gone" }, 410);
      return c.json({ email: change.newEmail }, 200);
    },
  );
}
