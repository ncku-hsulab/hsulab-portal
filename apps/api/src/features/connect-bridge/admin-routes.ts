import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema } from "../../http/contracts.ts";
import { isRecentlyVerified, json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  createCredential,
  credentialView,
  DEFAULT_OVERLAP_MINUTES,
  MAX_OVERLAP_MINUTES,
  revokeCredential,
  rotateCredential,
} from "./credentials.ts";

/**
 * Administrators manage the bridge credential (docs/CONNECT-BRIDGE.md): create the first one,
 * rotate it with an overlap, revoke at once. Creating and rotating need a recent verification
 * and show the new token once; Portal keeps only its hash.
 */

const credentialSchema = z
  .object({
    id: z.uuid(),
    prefix: z.string(),
    scopes: z.array(z.string()),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    lastUsedAt: z.iso.datetime().nullable(),
    active: z.boolean(),
  })
  .openapi("BridgeCredential");
const listSchema = z.object({ items: z.array(credentialSchema) }).openapi("BridgeCredentialList");
const createdSchema = z
  .object({
    /** Shown once: put it in connect-api's Secret as HSULAB_PORTAL_BRIDGE_TOKEN. */
    token: z.string(),
    item: credentialSchema,
    /** Rotation only: until when the previous credential keeps working. */
    previousValidUntil: z.iso.datetime().nullable(),
  })
  .openapi("CreatedBridgeCredential");
const rotateSchema = z
  .object({
    overlapMinutes: z
      .number()
      .int()
      .min(0)
      .max(MAX_OVERLAP_MINUTES)
      .default(DEFAULT_OVERLAP_MINUTES),
  })
  .strict()
  .openapi("RotateBridgeCredential");

export function registerBridgeAdminRoutes({ app, db, authenticateRequest }: RouteContext): void {
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
    409: json(errorSchema),
  };
  async function admin(c: Context, recent: boolean) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!hasAdminRole(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    if (recent && !isRecentlyVerified(auth))
      return { response: c.json({ error: "recent_login_required" }, 403) } as const;
    return { auth } as const;
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/connect-bridge/credentials",
      tags: ["connect-bridge"],
      description: "Bridge credentials, newest first (never the token or its hash).",
      responses: { 200: json(listSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c, false);
      if ("response" in result) return result.response;
      const rows = await db.bridgeCredential.findMany({ orderBy: { createdAt: "desc" }, take: 20 });
      const now = new Date();
      return c.json({ items: rows.map((row) => credentialView(row, now)) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/connect-bridge/credentials",
      tags: ["connect-bridge"],
      description:
        "Creates the bridge credential when none is current (409 otherwise: rotate it). Needs a recent verification. The token is shown once.",
      responses: { 200: json(createdSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c, true);
      if ("response" in result) return result.response;
      const created = await createCredential(db, result.auth.user.id);
      if (!created) return c.json({ error: "credential_exists" }, 409);
      return c.json(
        { token: created.token, item: credentialView(created.row), previousValidUntil: null },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/connect-bridge/credentials/rotate",
      tags: ["connect-bridge"],
      description:
        "Replaces the current credential. The previous one keeps working for `overlapMinutes` (0–1440, default 60; 0 ends it now); one rotated earlier and still in its overlap ends now. Needs a recent verification. The token is shown once.",
      request: { body: json(rotateSchema) },
      responses: { 200: json(createdSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c, true);
      if ("response" in result) return result.response;
      const { overlapMinutes } = c.req.valid("json");
      const rotated = await rotateCredential(db, result.auth.user.id, overlapMinutes);
      if (!rotated) return c.json({ error: "no_current_credential" }, 409);
      return c.json(
        {
          token: rotated.token,
          item: credentialView(rotated.row),
          previousValidUntil: rotated.previousValidUntil.toISOString(),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/connect-bridge/credentials/{id}/revoke",
      tags: ["connect-bridge"],
      description: "Ends a credential at once, including one in its rotation overlap.",
      request: { params: z.object({ id: z.uuid() }) },
      responses: { 200: json(z.object({ ok: z.literal(true) })), ...errors },
    }),
    async (c) => {
      const result = await admin(c, false);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      return (await revokeCredential(db, result.auth.user.id, id))
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );
}
