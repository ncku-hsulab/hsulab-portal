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
 * `revocations: [{keyId, chainSeq, headHash, envelope}]`, which hsulabd reads. The store only lowers a
 * key's position and never deletes a row (ConnectKeyRevocation triggers). Every entry must carry its
 * signed envelope; Portal does not verify it (hsulabd does), but it refuses and never serves an unsigned one.
 * A key that names another user than the stored row is refused by itself: the rest of the batch is stored.
 */

export const REVOCATIONS_PATH = "/api/v1/connect-bridge/revocations";
const MAX_REVOCATIONS = 5000;
const MAX_ENVELOPE_BYTES = 16 * 1024;

export const revocationItemSchema = z
  .object({
    userId: z.uuid(),
    keyId: z.string().min(1).max(200),
    chainSeq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    headHash: z.string().min(1).max(100),
    envelope: z.record(z.string(), z.unknown()),
  })
  .strict();

export const revocationsBodySchema = z
  // The full set may be empty: Connect pushes only signed revocations, and it sends the chain roots after this
  // batch is accepted, so refusing an empty set would hold the chain roots back from every snapshot.
  .object({ revocations: z.array(revocationItemSchema).max(MAX_REVOCATIONS) })
  .strict()
  .openapi("ConnectRevocationsBatch");

export type RevocationItem = z.infer<typeof revocationItemSchema>;
export type StoredKeyPosition = { keyId: string; userId: string; chainSeq: number };

export const REVOCATION_USER_CONFLICT = "revocation_user_conflict" as const;
export type RevocationRefusal = {
  keyId: string;
  userId: string;
  error: typeof REVOCATION_USER_CONFLICT;
};

export type RevocationPlan = { writes: RevocationItem[]; refused: RevocationRefusal[] };

/**
 * Which rows to write, per entry. Each key keeps its lowest position: an incoming position is written when
 * the key is new or lower than the stored one; a higher or equal one changes nothing. A key belongs to one
 * user: an entry that names another user than the stored row, or than an earlier entry of the same batch
 * for that key, is refused by itself. The lowest position per key wins within the accepted entries.
 */
export function planRevocations(
  stored: readonly StoredKeyPosition[],
  incoming: readonly RevocationItem[],
): RevocationPlan {
  const known = new Map(stored.map((row) => [row.keyId, row]));
  const batchOwner = new Map<string, string>();
  const best = new Map<string, RevocationItem>();
  const refused: RevocationRefusal[] = [];
  for (const item of incoming) {
    const owner = known.get(item.keyId)?.userId ?? batchOwner.get(item.keyId);
    if (owner === undefined) batchOwner.set(item.keyId, item.userId);
    else if (owner !== item.userId) {
      refused.push({ keyId: item.keyId, userId: item.userId, error: REVOCATION_USER_CONFLICT });
      continue;
    }
    const seen = best.get(item.keyId);
    if (!seen || item.chainSeq < seen.chainSeq) best.set(item.keyId, item);
  }
  const writes: RevocationItem[] = [];
  for (const item of best.values()) {
    const row = known.get(item.keyId);
    if (!row || item.chainSeq < row.chainSeq) writes.push(item);
  }
  return { writes: writes.sort((a, b) => a.keyId.localeCompare(b.keyId)), refused };
}

export type RevocationStoreResult =
  | { ok: true; stored: number; refused: RevocationRefusal[] }
  | { ok: false; refusal: "revocation_conflict" };

/**
 * Stores the batch in one serializable transaction and bumps the directory generation when it changed.
 * Refused entries are audited after it, so the record survives.
 */
export async function storeRevocations(
  db: Db,
  incoming: readonly RevocationItem[],
): Promise<RevocationStoreResult> {
  let result: RevocationStoreResult;
  try {
    result = await db.$transaction(
      async (tx) => {
        const rows = await tx.connectKeyRevocation.findMany({
          where: { keyId: { in: [...new Set(incoming.map((item) => item.keyId))] } },
          select: { keyId: true, userId: true, chainSeq: true },
        });
        const plan = planRevocations(rows, incoming);
        for (const item of plan.writes) {
          const data = {
            userId: item.userId,
            chainSeq: item.chainSeq,
            headHash: item.headHash,
            envelope: item.envelope as Prisma.InputJsonValue,
          };
          await tx.connectKeyRevocation.upsert({
            where: { keyId: item.keyId },
            create: { keyId: item.keyId, ...data },
            update: data,
          });
        }
        if (plan.writes.length) {
          await tx.connectDirectoryState.update({
            where: { id: 1 },
            data: { generation: { increment: 1 } },
          });
        }
        return { ok: true as const, stored: plan.writes.length, refused: plan.refused };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (isTransactionWriteConflict(error) || (error as { code?: string }).code === "P2002")
      return { ok: false, refusal: "revocation_conflict" };
    throw error;
  }
  if (result.refused.length) {
    console.error("connect revocations refused", result.refused.length);
    await db.auditEvent.createMany({
      data: result.refused.map((refusal) => ({
        actorId: null,
        action: "connect.revocations.refused",
        targetType: "connect_revocation",
        targetId: refusal.keyId,
        outcome: "refused",
        detail: { refusal: refusal.error, keyId: refusal.keyId, userId: refusal.userId },
      })),
    });
  }
  return result;
}

const refusedSchema = z.object({
  keyId: z.string(),
  userId: z.uuid(),
  error: z.literal(REVOCATION_USER_CONFLICT),
});

export function registerRevocationsBridgeRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: REVOCATIONS_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `P10. Device-key revocations (scope \`roster:write\`): the revocations Connect knows, as {userId, keyId, chainSeq, headHash, envelope}, the full set (which may be empty) or the changed ones; every entry needs its signed envelope (400 otherwise). Stored as the lowest position per key; a position is never raised and a row is never deleted. An entry whose key names another user than before is refused by itself: the answer is \`{stored, refused: [{keyId, userId, error: "revocation_user_conflict"}]}\` and the rest is stored. Portal serves them in the directory snapshot as \`revocations\` and does not verify the envelopes.`,
      request: { body: { content: { "application/json": { schema: revocationsBodySchema } } } },
      responses: {
        200: {
          description: "Processed: the stored count and the refused entries",
          content: {
            "application/json": {
              schema: z.object({ stored: z.number().int(), refused: z.array(refusedSchema) }),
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
    const body = revocationsBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    for (const item of body.data.revocations) {
      if (JSON.stringify(item.envelope).length > MAX_ENVELOPE_BYTES)
        return c.json({ error: "invalid_request" }, 400);
    }
    const allowed = await take(deps.db, bridgeLimits.revocations);
    if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
    const result = await storeRevocations(deps.db, body.data.revocations);
    if (!result.ok) return c.json({ error: result.refusal }, 503);
    return c.json({ stored: result.stored, refused: result.refused }, 200);
  });
}
