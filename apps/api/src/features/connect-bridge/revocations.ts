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
 * carry its signed envelope; Portal does not verify it (hsulabd does), but it refuses an unsigned one.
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
      description: `P10. Device-key revocations (scope \`roster:write\`): the revocations Connect knows, as {userId, keyId, chainSeq, headHash, envelope}, the full set (which may be empty) or the changed ones; every entry needs its signed envelope (400 otherwise). Stored as the lowest position per user and key; a position is never raised and a row is never deleted. The same key under another user is another entry. The answer is \`{stored}\`. Portal serves them in the directory snapshot as \`revocations\` and does not verify the envelopes.`,
      request: { body: { content: { "application/json": { schema: revocationsBodySchema } } } },
      responses: {
        200: {
          description: "Processed: the stored count",
          content: {
            "application/json": {
              schema: z.object({ stored: z.number().int() }),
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
    return c.json({ stored: result.stored }, 200);
  });
}
