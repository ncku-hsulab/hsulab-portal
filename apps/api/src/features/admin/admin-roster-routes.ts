import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { adminRosterState, isAdministrator } from "../../lib/admin-roster.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  parseRosterEnvelope,
  rosterEnvelopeSchema,
  storeRosterVersions,
} from "../connect-bridge/admin-roster.ts";
import { passkeyCanSign, passkeyKeyId } from "../connect-bridge/device-link.ts";
import { adminRosterPasskey } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";

/**
 * 管理員 (2026-12-09): who the administrators are, from the signed roster once it exists. Read-only
 * here: a change is drafted, signed with a Passkey and submitted to HsuLab Connect by the browser
 * (Connect never signs), and Portal learns the new version over the bridge (P9). Before the genesis
 * the list is the people who hold the `admin` role, and `passkeyReady` says who can sign the first one.
 */

const personSchema = z
  .object({
    userId: z.uuid(),
    name: z.string(),
    email: z.string(),
    /** Has a Passkey that can sign for Connect (Portal's view; Connect still decides). */
    passkeyReady: z.boolean(),
    /** An administrator by the rule right now. */
    admin: z.boolean(),
    /** The key IDs of this person's Passkeys that can sign (the chain roots a version may name). */
    passkeyKeyIds: z.array(z.string()),
  })
  .openapi("AdminRosterPerson");

export const adminRosterSchema = z
  .object({
    genesis: z.boolean(),
    status: z.enum(["legacy", "verified", "failed"]),
    version: z.number().int().nullable(),
    hash: z.string().nullable(),
    issuedAt: z.iso.datetime().nullable(),
    /** Who signed the latest version, when its signature is a Passkey of a current account. */
    signedBy: z.object({ userId: z.uuid(), name: z.string() }).nullable(),
    /** Active accounts that are administrators by the rule. */
    admins: z.array(personSchema),
    /** Active person accounts, the candidates for 新增管理員. */
    people: z.array(personSchema),
  })
  .openapi("AdminRoster");

export const ADMIN_ROSTER_PATH = "/api/v1/admin/admin-roster";
export const ADMIN_ROSTER_VERSIONS_PATH = `${ADMIN_ROSTER_PATH}/versions`;

export function registerAdminRosterRoutes({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: ADMIN_ROSTER_PATH,
      description:
        "The administrators and the people who can be added (管理員). Admins only. Changes are signed in the browser and submitted to Connect; this reads the roster Portal has.",
      responses: {
        200: json(adminRosterSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const state = adminRosterState();
      const [stored, people] = await Promise.all([
        db.adminRosterVersion.findFirst({
          orderBy: { version: "desc" },
          select: { version: true, hash: true, issuedAt: true, envelope: true },
        }),
        db.user.findMany({
          where: { status: "ACTIVE", kind: "PERSON", mfaRecoveryRequired: false },
          orderBy: { displayName: "asc" },
          select: {
            id: true,
            kind: true,
            status: true,
            displayName: true,
            email: true,
            passkeys: { select: { publicKey: true } },
            roles: { select: { role: { select: { key: true } } } },
          },
        }),
      ]);
      // Key IDs of each person's signing passkeys: naming the signer of the latest version.
      const keyIds = new Map<string, string[]>();
      const rows = people.map((person) => {
        const usable = person.passkeys.filter((passkey) =>
          passkeyCanSign(new Uint8Array(passkey.publicKey)),
        );
        keyIds.set(
          person.id,
          usable.map((passkey) => passkeyKeyId(new Uint8Array(passkey.publicKey))),
        );
        return {
          userId: person.id,
          name: person.displayName,
          email: person.email,
          passkeyReady: usable.length > 0,
          passkeyKeyIds: keyIds.get(person.id) ?? [],
          admin: isAdministrator(
            person,
            person.roles.map((row) => row.role.key),
            state,
          ),
        };
      });
      const signers = new Set(stored ? latestSignatureKeyIds(stored) : []);
      const signer = people.find((person) =>
        keyIds.get(person.id)!.some((keyId) => signers.has(keyId)),
      );
      return c.json(
        {
          // `genesis`: a signed roster is stored. `status`: whether its list decides who is an
          // administrator now (legacy: the genesis is not set in this release; failed: the stored
          // chain does not verify, so nobody is one).
          genesis: stored !== null,
          status: state.status === "unloaded" ? "failed" : state.status,
          version: stored?.version ?? null,
          hash: stored?.hash ?? null,
          issuedAt: stored?.issuedAt.toISOString() ?? null,
          signedBy: signer ? { userId: signer.id, name: signer.displayName } : null,
          admins: rows.filter((row) => row.admin),
          people: rows,
        },
        200,
      );
    },
  );

  // The second submission path (review H3): an administrator of the current roster hands Portal the
  // signed version they just gave Connect. Portal stores it only if the whole chain verifies with the
  // protocol's verifier from the pinned genesis and it is exactly the next version. The same envelope
  // again is a no-op; a different one for a stored version is a 409.
  app.openapi(
    createRoute({
      method: "post",
      path: ADMIN_ROSTER_VERSIONS_PATH,
      description:
        "Submits one signed administrator roster version (hsulab.admin-roster/1, the envelope Connect accepted) to Portal (管理員). Administrators of the current verified roster only. Stored only if the whole chain verifies from the pinned genesis and the version is the next one; the same version again changes nothing. 409 `roster_version_conflict`, `roster_version_gap`, `roster_chain_conflict`, `roster_issued_before_previous`, `roster_chain_invalid` or `roster_rollback` when it does not fit; Before the genesis is pinned in this release, only a legacy administrator (the `admin` role) may submit, from the browser; the bridge answers 409 `roster_not_pinned` until the pin.",
      request: { body: { content: { "application/json": { schema: rosterEnvelopeSchema } } } },
      responses: {
        200: json(
          z.object({
            stored: z.number().int(),
            current: z.object({ version: z.number().int(), hash: z.string() }).nullable(),
          }),
        ),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const state = adminRosterState();
      // H-2: before the genesis is pinned, the browser of a legacy administrator (the `admin` role) is
      // the only writer; after the pin, only an administrator of the verified roster.
      if (state.status === "legacy") {
        if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      } else if (state.status !== "verified" || !state.roster.userIds.has(auth.user.id)) {
        return c.json({ error: "forbidden" }, 403);
      }
      const parsed = parseRosterEnvelope(c.req.valid("json"));
      if (!parsed) return c.json({ error: "roster_invalid" }, 400);
      const result = await storeRosterVersions(db, [parsed], {
        actorId: auth.user.id,
        browserGenesis: true,
      });
      if (!result.ok) {
        return c.json(
          { error: result.refusal },
          result.refusal === "roster_verifier_unavailable" ? 503 : 409,
        );
      }
      return c.json({ stored: result.stored, current: result.current }, 200);
    },
  );

  // Before the genesis: a reminder to an administrator who cannot sign yet (a notification, once a day).
  app.openapi(
    createRoute({
      method: "post",
      path: `${ADMIN_ROSTER_PATH}/reminders/{id}`,
      description:
        "Sends an administrator without a signing Passkey a reminder to set one up, before the first list is signed (管理員). Admins only; only while no roster exists.",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(z.object({ ok: z.literal(true) })),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const result = await db.$transaction(async (tx) => {
        if (adminRosterState().status !== "legacy" || (await tx.adminRosterVersion.count()) > 0)
          return "not_before_genesis" as const;
        const person = await tx.user.findUnique({
          where: { id },
          include: {
            roles: { include: { role: true } },
            passkeys: { select: { publicKey: true } },
          },
        });
        if (!person || person.kind !== "PERSON") return "not_found" as const;
        if (
          !isAdministrator(
            person,
            person.roles.map((row) => row.role.key),
            adminRosterState(),
          )
        )
          return "not_found" as const;
        if (person.passkeys.some((row) => passkeyCanSign(new Uint8Array(row.publicKey))))
          return "already_ready" as const;
        const day = new Date().toISOString().slice(0, 10);
        await notify(tx, adminRosterPasskey, {
          recipients: [id],
          subject: { type: "user", id },
          actorId: auth.user.id,
          data: {},
          dedupeKey: `admin.roster_passkey:${id}:${day}`,
        });
        return "sent" as const;
      });
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result !== "sent") return c.json({ error: result }, 409);
      return c.json({ ok: true as const }, 200);
    },
  );
}

/** The signature key IDs of the envelope a stored roster version holds. */
function latestSignatureKeyIds(row: { envelope: unknown }): string[] {
  const envelope = row.envelope as { signatures?: { keyId?: unknown }[] };
  return (envelope.signatures ?? []).flatMap((sig) =>
    typeof sig.keyId === "string" ? [sig.keyId] : [],
  );
}
