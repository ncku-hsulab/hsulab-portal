import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import type { Db } from "../../lib/db.ts";
import { adminRosterState, administratorWhere, isAdministrator } from "../../lib/admin-roster.ts";
import { signingPasskeyKeyIds } from "./device-link.ts";

/**
 * The trust anchors of the web terminal (hsulab-connect PROTOCOL.md 12.8): the passkey key IDs
 * a machine's genesis may be rooted in. A genesis is anchored when one of its signer chains
 * roots in one of its owner's signing passkeys as Portal lists them, or, for a LAB machine, in
 * one of the current administrators' passkeys. The browser asks with the owner from the signed
 * genesis, so an anchor never comes from Connect's word alone. Signed-in, active accounts only.
 */

export const TRUST_ANCHORS_PATH = "/api/v1/connect/trust-anchors";

const trustAnchorsQuery = z.object({
  userId: z.uuid(),
  /** `1`: also the passkeys of every current administrator (a LAB genesis). */
  admins: z.enum(["0", "1"]).default("0"),
});
const trustAnchorsSchema = z
  .object({
    /** `sha256:` + hex SHA-256 of the passkey's COSE key, sorted; [] when unknown or inactive. */
    keyIds: z.array(z.string().regex(/^sha256:[0-9a-f]{64}$/)),
  })
  .openapi("ConnectTrustAnchors");

/**
 * The key IDs of one person's signing passkeys, plus, with `withAdmins`, those of every current
 * administrator. An account that is not ACTIVE, or must recover its sign-in methods, counts as
 * absent (the same test the directory uses for `status`). Read-only and cheap: no writes.
 */
export async function trustAnchorKeyIds(
  db: Db,
  userId: string,
  withAdmins: boolean,
): Promise<string[]> {
  const state = adminRosterState();
  const rows = await db.user.findMany({
    where: {
      status: "ACTIVE",
      mfaRecoveryRequired: false,
      OR: [{ id: userId }, ...(withAdmins ? [administratorWhere(state)] : [])],
    },
    select: {
      id: true,
      roles: { select: { role: { select: { key: true } } } },
      passkeys: { select: { publicKey: true } },
    },
  });
  // The administrator rule again, over the rows the query found (the query alone is not the rule).
  const counted = rows.filter(
    (row) =>
      row.id === userId ||
      (withAdmins &&
        isAdministrator(
          { id: row.id, kind: "PERSON", status: "ACTIVE" },
          row.roles.map((link) => link.role.key),
          state,
        )),
  );
  return signingPasskeyKeyIds(
    counted.flatMap((row) => row.passkeys.map((passkey) => new Uint8Array(passkey.publicKey))),
  );
}

export function registerTrustAnchorRoutes({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: TRUST_ANCHORS_PATH,
      tags: ["connect-bridge"],
      description:
        "The passkey key IDs the web terminal trusts for a machine's genesis: the user's signing passkeys, plus every current administrator's when `admins=1` (LAB). A user reads only their own; an administrator reads any user's and the administrators' (403 otherwise). Signed-in, active accounts only; an unknown or inactive user gets [].",
      request: { query: trustAnchorsQuery },
      responses: {
        200: json(trustAnchorsSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (auth.recoveryRequired || auth.user.status !== "ACTIVE" || auth.user.mfaRecoveryRequired)
        return c.json({ error: "forbidden" }, 403);
      const { userId, admins } = c.req.valid("query");
      // L-1: a user reads only their own key IDs and no administrator's; an administrator reads any.
      const callerIsAdmin = isAdministrator(
        { id: auth.user.id, kind: auth.user.kind, status: auth.user.status },
        auth.roles,
        adminRosterState(),
      );
      if (!callerIsAdmin && (userId !== auth.user.id || admins === "1"))
        return c.json({ error: "forbidden" }, 403);
      const keyIds = await trustAnchorKeyIds(db, userId, admins === "1");
      return c.json({ keyIds }, 200);
    },
  );
}
