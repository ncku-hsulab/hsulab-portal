import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import {
  bridgeCaller,
  bridgeErrorSchema,
  bridgeRateLimitedSchema,
  bridgeSecurity,
  rateLimited,
  type BridgeDeps,
} from "./context.ts";
import { bridgeLimits, take } from "./rate.ts";

/**
 * Device-key revocations from HsuLab Connect (protocol v0.9.1). Connect posts the revocations it knows
 * (the full set, or the ones that changed) and Portal keeps them in the signed directory snapshot as
 * `revocations: [{keyId, chainSeq, headHash, envelope}]`, which hsulabd reads. The store keeps one row per
 * member and key, only lowers its position and never deletes it (ConnectKeyRevocation triggers). A key is not
 * secret, so another member may hold it in their own chain: their revocation is theirs alone. Every entry must
 * carry its signed envelope; Portal does not verify it (hsulabd does), but it refuses an unsigned one. An entry
 * that Portal refuses is reported by itself and never holds back the others (PROTOCOL.md 12.35, rule 10).
 */

export const REVOCATIONS_PATH = "/api/v1/connect-bridge/revocations";
/** About 340 links of 1.5 KB. The protocol allows 1024; so long a chain is not expected, and its revocations are refused. */
const MAX_ENVELOPE_BYTES = 512 * 1024;

/** JSON writes `\u` only for control characters and lone surrogates; PostgreSQL's jsonb refuses some of them. */
const storable = (envelope: unknown) => !JSON.stringify(envelope).includes("\\u");

export const revocationItemSchema = z
  .object({
    userId: z.uuid(),
    keyId: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    // The column is a 32-bit integer.
    chainSeq: z.number().int().min(1).max(2_147_483_647),
    // SHA-256 in base64url.
    headHash: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    envelope: z.record(z.string(), z.unknown()).refine(storable),
  })
  .strict();

/** The batch as documented. The route reads it as `batchSchema`, so that one bad entry is refused alone. */
const revocationsBodySchema = z
  .object({ revocations: z.array(revocationItemSchema) })
  .strict()
  .openapi("ConnectRevocationsBatch");
// The full set may be empty: Connect pushes only signed revocations. The bridge's body limit bounds it.
const batchSchema = z.object({ revocations: z.array(z.unknown()) }).strict();

/** `code` is the field that Connect logs and counts; the IDs are there when the entry has valid ones. */
const refusalSchema = z.object({
  userId: revocationItemSchema.shape.userId.optional(),
  keyId: revocationItemSchema.shape.keyId.optional(),
  code: z.enum(["invalid_entry", "envelope_too_large"]),
});
export type RevocationRefusal = z.infer<typeof refusalSchema>;

export type RevocationItem = z.infer<typeof revocationItemSchema>;

/** Judges each entry by itself: the ones that can be stored, and the others with the reason. */
export function sortRevocations(entries: readonly unknown[]) {
  const accepted: RevocationItem[] = [];
  const refused: RevocationRefusal[] = [];
  for (const entry of entries) {
    const item = revocationItemSchema.safeParse(entry);
    if (!item.success) refused.push({ ...idsOf(entry), code: "invalid_entry" });
    else if (Buffer.byteLength(JSON.stringify(item.data.envelope)) > MAX_ENVELOPE_BYTES)
      refused.push({ ...idsOf(entry), code: "envelope_too_large" });
    else accepted.push(item.data);
  }
  return { accepted, refused };
}

function idsOf(entry: unknown): Omit<RevocationRefusal, "code"> {
  const { userId, keyId } = (entry ?? {}) as Record<string, unknown>;
  return {
    userId: revocationItemSchema.shape.userId.safeParse(userId).data,
    keyId: revocationItemSchema.shape.keyId.safeParse(keyId).data,
  };
}

type KeyPosition = Pick<RevocationItem, "userId" | "keyId" | "chainSeq">;

const pairOf = ({ userId, keyId }: Pick<KeyPosition, "userId" | "keyId">) => `${userId} ${keyId}`;

/** The entries to write, ordered: the lowest position per member and key, when it is new or below the stored one. */
export function planRevocations(
  stored: readonly KeyPosition[],
  incoming: readonly RevocationItem[],
): RevocationItem[] {
  const lowest = new Map(stored.map((row) => [pairOf(row), row.chainSeq]));
  const writes = new Map<string, RevocationItem>();
  for (const item of incoming) {
    const pair = pairOf(item);
    if (item.chainSeq >= (lowest.get(pair) ?? Infinity)) continue;
    lowest.set(pair, item.chainSeq);
    writes.set(pair, item);
  }
  return [...writes].sort(([a], [b]) => a.localeCompare(b)).map(([, item]) => item);
}

export type RevocationStoreResult =
  | { ok: true; stored: number }
  | { ok: false; refusal: "revocation_conflict" };

/** Stores the batch in one serializable transaction and bumps the directory generation when it changed. */
export async function storeRevocations(
  db: Db,
  incoming: readonly RevocationItem[],
): Promise<RevocationStoreResult> {
  try {
    return await db.$transaction(
      async (tx) => {
        const rows = await tx.connectKeyRevocation.findMany({
          where: { keyId: { in: [...new Set(incoming.map((item) => item.keyId))] } },
          select: { keyId: true, userId: true, chainSeq: true },
        });
        const writes = planRevocations(rows, incoming);
        for (const { userId, keyId, chainSeq, headHash, envelope } of writes) {
          const position = { chainSeq, headHash, envelope: envelope as Prisma.InputJsonValue };
          await tx.connectKeyRevocation.upsert({
            where: { userId_keyId: { userId, keyId } },
            create: { userId, keyId, ...position },
            update: position,
          });
        }
        if (writes.length) {
          await tx.connectDirectoryState.update({
            where: { id: 1 },
            data: { generation: { increment: 1 } },
          });
        }
        return { ok: true as const, stored: writes.length };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (isTransactionWriteConflict(error) || (error as { code?: string }).code === "P2002")
      return { ok: false, refusal: "revocation_conflict" };
    throw error;
  }
}

export function registerRevocationsBridgeRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: REVOCATIONS_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `P10. Device-key revocations (scope \`roster:write\`): the revocations Connect knows, as {userId, keyId, chainSeq, headHash, envelope}, the full set (which may be empty) or the changed ones; every entry needs its signed envelope of at most 512 KiB. An entry that cannot be stored is refused by itself and the rest of the batch is stored: the answer is \`{stored, refused: [{userId, keyId, code}]}\`, with \`code\` \`invalid_entry\` or \`envelope_too_large\`. Stored as the lowest position per user and key; a position is never raised and a row is never deleted. The same key under another user is another entry. Portal serves them in the directory snapshot as \`revocations\` and does not verify the envelopes.`,
      request: { body: { content: { "application/json": { schema: revocationsBodySchema } } } },
      responses: {
        200: {
          description: "Processed: the stored count and the refused entries",
          content: {
            "application/json": {
              schema: z.object({ stored: z.number().int(), refused: z.array(refusalSchema) }),
            },
          },
        },
        400: {
          description: "Malformed",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        401: {
          description: "Not a bridge credential",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        403: {
          description: "Missing scope",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        429: {
          description: "Limit reached",
          content: { "application/json": { schema: bridgeRateLimitedSchema } },
        },
        503: {
          description: "Bridge not configured, or a concurrent write: retry the batch",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
      },
    }),
  );
  app.post(REVOCATIONS_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "roster:write");
    if ("response" in auth) return auth.response;
    const body = batchSchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const allowed = await take(deps.db, bridgeLimits.revocations);
    if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
    const { accepted, refused } = sortRevocations(body.data.revocations);
    if (refused.length) console.error("connect revocations refused", refused.length);
    const result = await storeRevocations(deps.db, accepted);
    if (!result.ok) return c.json({ error: result.refusal }, 503);
    return c.json({ stored: result.stored, refused }, 200);
  });
}
