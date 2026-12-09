import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { isAdministrator, readLatestRoster } from "../../lib/admin-roster.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { passkeyCanSign, passkeyKeyId } from "../connect-bridge/device-link.ts";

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
  })
  .openapi("AdminRosterPerson");

export const adminRosterSchema = z
  .object({
    genesis: z.boolean(),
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
      const [roster, people] = await Promise.all([
        readLatestRoster(db),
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
          admin: isAdministrator(
            person,
            person.roles.map((row) => row.role.key),
            roster,
          ),
        };
      });
      const latest = roster
        ? await db.adminRosterVersion.findUnique({
            where: { version: roster.version },
            select: { envelope: true },
          })
        : null;
      const signers = new Set(latest ? latestSignatureKeyIds(latest) : []);
      const signer = people.find((person) =>
        keyIds.get(person.id)!.some((keyId) => signers.has(keyId)),
      );
      return c.json(
        {
          genesis: roster !== null,
          version: roster?.version ?? null,
          hash: roster?.hash ?? null,
          issuedAt: roster?.issuedAt.toISOString() ?? null,
          signedBy: signer ? { userId: signer.id, name: signer.displayName } : null,
          admins: rows.filter((row) => row.admin),
          people: rows,
        },
        200,
      );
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
