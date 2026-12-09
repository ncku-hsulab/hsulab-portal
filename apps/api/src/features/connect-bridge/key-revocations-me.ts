import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { adminRosterState } from "../../lib/admin-roster.ts";
import { isCanonical, parseStrict } from "../../../../../packages/connect-jcs.ts";
import { storeRevocations, REVOCATION_USER_CONFLICT, type RevocationItem } from "./revocations.ts";

/**
 * The second delivery path for device-key revocations (review E-1). The browser signs one
 * `hsulab.key-revocation/1` document per key a revocation removes, Connect accepts them, and then the same
 * signed documents come here. Portal does not verify the signatures (hsulabd does), but it checks the shape
 * strictly: the envelope is `{payload, signatures, chains?}`, the payload is base64url of one canonical JSON
 * object of the protocol's document, and the document's fields are the protocol's. A document's user must be
 * the caller, or the caller is an administrator of the verified roster (the catch-up of an administrator's
 * key). Stored in the same ConnectKeyRevocation store as Connect's push, so the directory snapshot carries it.
 */

export const KEY_REVOCATIONS_ME_PATH = "/api/v1/me/key-revocations";
const MAX_DOCUMENTS = 32;
const MAX_PAYLOAD_CHARS = 16 * 1024;

/** The envelope as the browser sends it (the same keys signing produces; nothing else). */
export const revocationEnvelopeSchema = z
  .object({
    payload: z.string().min(1).max(MAX_PAYLOAD_CHARS),
    signatures: z.array(z.record(z.string(), z.unknown())).min(1).max(16),
    chains: z.array(z.unknown()).max(16).optional(),
  })
  .strict();

export const keyRevocationsBodySchema = z
  .object({ documents: z.array(revocationEnvelopeSchema).min(1).max(MAX_DOCUMENTS) })
  .strict();

/** The protocol's hsulab.key-revocation/1 fields, exactly (protocol v0.9.1, pkg/policy/revocation.go). */
const revocationDocumentSchema = z
  .object({
    type: z.literal("hsulab.key-revocation/1"),
    userId: z.uuid(),
    keyId: z.string().min(1).max(200),
    revokedAtChainSeq: z.number().int().min(1).max(2_147_483_647),
    revokedAtHeadHash: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    rosterVersion: z.number().int().min(0).max(2_147_483_647),
    issuedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  })
  .strict();

export type RevocationDocument = z.infer<typeof revocationDocumentSchema>;

/**
 * The document a signed envelope carries, or null: the payload must be base64url of exactly the canonical
 * bytes of one JSON object (no padding, no other alphabet), and the fields must match the protocol's shape.
 */
export function revocationDocumentOf(
  envelope: z.infer<typeof revocationEnvelopeSchema>,
): RevocationDocument | null {
  if (!/^[A-Za-z0-9_-]+$/.test(envelope.payload)) return null;
  const bytes = Buffer.from(envelope.payload, "base64url");
  if (bytes.toString("base64url") !== envelope.payload) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  if (!isCanonical(bytes)) return null;
  let value: unknown;
  try {
    value = parseStrict(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const parsed = revocationDocumentSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function registerKeyRevocationRoutes({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "post",
      path: KEY_REVOCATIONS_ME_PATH,
      description:
        "The signed device-key revocations (hsulab.key-revocation/1, protocol v0.9.1) that Connect has accepted, the same documents, as the second delivery path (the browser mirrors them after Connect accepts). Body `{documents: [{payload, signatures, chains?}]}`, up to 32. Each payload must be the canonical signed document and its `userId` must be the caller, or the caller must be an administrator of the verified roster (a catch-up of an administrator's key). Portal stores them in the same store as Connect's push, keeping the lowest position per key and never raising one; signatures are not verified here (hsulabd verifies them). Answers `{stored, refused}`; an entry whose key names another user than before is refused by itself (`revocation_user_conflict`).",
      request: { body: { content: { "application/json": { schema: keyRevocationsBodySchema } } } },
      responses: {
        200: json(
          z.object({
            stored: z.number().int(),
            refused: z.array(
              z.object({
                keyId: z.string(),
                userId: z.uuid(),
                error: z.literal(REVOCATION_USER_CONFLICT),
              }),
            ),
          }),
        ),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const state = adminRosterState();
      const administrator = state.status === "verified" && state.roster.userIds.has(auth.user.id);
      const items: RevocationItem[] = [];
      for (const envelope of c.req.valid("json").documents) {
        const document = revocationDocumentOf(envelope);
        if (!document) return c.json({ error: "revocation_invalid" }, 400);
        if (document.userId !== auth.user.id && !administrator)
          return c.json({ error: "forbidden" }, 403);
        items.push({
          userId: document.userId,
          keyId: document.keyId,
          chainSeq: document.revokedAtChainSeq,
          headHash: document.revokedAtHeadHash,
          envelope: envelope as Record<string, unknown>,
        });
      }
      const result = await storeRevocations(db, items);
      if (!result.ok) return c.json({ error: result.refusal }, 503);
      return c.json({ stored: result.stored, refused: result.refused }, 200);
    },
  );
}
