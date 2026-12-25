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
 * Each user's current chain root, from HsuLab Connect (round 3). Connect posts `{chainRoots:
 * [{userId, rootKeyId, generation}]}`, the full set or the changed ones. Portal keeps the latest per user
 * (ConnectChainRoot) and serves them in the signed directory snapshot as `chainRoots`. The generation only
 * goes up. A user whose entry cannot be stored (a lower generation, or another root at the same one) is
 * refused by itself: the other users in the batch are stored, and the answer lists each refused user with
 * its code. Each refusal is written to the audit trail.
 */

export const CHAIN_ROOTS_PATH = "/api/v1/connect-bridge/chain-roots";
const MAX_CHAIN_ROOTS = 5000;

export const chainRootItemSchema = z
  .object({
    userId: z.uuid(),
    rootKeyId: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    generation: z.number().int().min(0).max(2_147_483_647),
  })
  .strict();

export const chainRootsBodySchema = z
  .object({ chainRoots: z.array(chainRootItemSchema).min(1).max(MAX_CHAIN_ROOTS) })
  .strict()
  .openapi("ConnectChainRootsBatch");

export type ChainRootItem = z.infer<typeof chainRootItemSchema>;
export type StoredChainRoot = { userId: string; rootKeyId: string; chainGeneration: number };

export type ChainRootRefusalCode = "chain_root_lower_generation" | "chain_root_conflict";
export type ChainRootRefusal = { userId: string; error: ChainRootRefusalCode };

export type ChainRootPlan = { writes: ChainRootItem[]; refused: ChainRootRefusal[] };

/**
 * Which rows to write, per user. Within the batch the highest generation per user is the one considered;
 * a user with two roots at the same generation is refused as a conflict. Against the stored row: a higher
 * generation is written, the same generation with the same root is a no-op, the same generation with
 * another root is refused, and a lower generation is refused. A refusal concerns that user only.
 */
export function planChainRoots(
  stored: readonly StoredChainRoot[],
  incoming: readonly ChainRootItem[],
): ChainRootPlan {
  const refused = new Map<string, ChainRootRefusalCode>();
  const best = new Map<string, ChainRootItem>();
  for (const item of incoming) {
    if (refused.has(item.userId)) continue;
    const seen = best.get(item.userId);
    if (!seen || item.generation > seen.generation) best.set(item.userId, item);
    else if (item.generation === seen.generation && item.rootKeyId !== seen.rootKeyId) {
      refused.set(item.userId, "chain_root_conflict");
      best.delete(item.userId);
    }
  }
  const known = new Map(stored.map((row) => [row.userId, row]));
  const writes: ChainRootItem[] = [];
  for (const item of [...best.values()].sort((a, b) => a.userId.localeCompare(b.userId))) {
    const row = known.get(item.userId);
    if (!row || item.generation > row.chainGeneration) writes.push(item);
    else if (item.generation < row.chainGeneration)
      refused.set(item.userId, "chain_root_lower_generation");
    else if (item.rootKeyId !== row.rootKeyId) refused.set(item.userId, "chain_root_conflict");
  }
  return {
    writes: writes.filter((item) => !refused.has(item.userId)),
    refused: [...refused]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([userId, error]) => ({
        userId,
        error,
      })),
  };
}

export type ChainRootStoreResult =
  | { ok: true; stored: number; refused: ChainRootRefusal[] }
  | { ok: false; refusal: "chain_root_retry" };

/**
 * Stores the batch in one serializable transaction; the directory generation moves when something changed.
 * The refused users are audited after it, so the record survives.
 */
export async function storeChainRoots(
  db: Db,
  incoming: readonly ChainRootItem[],
): Promise<ChainRootStoreResult> {
  let result: ChainRootStoreResult;
  try {
    result = await db.$transaction(
      async (tx) => {
        const rows = await tx.connectChainRoot.findMany({
          where: { userId: { in: [...new Set(incoming.map((item) => item.userId))] } },
          select: { userId: true, rootKeyId: true, chainGeneration: true },
        });
        const plan = planChainRoots(rows, incoming);
        const known = new Map(rows.map((row) => [row.userId, row.rootKeyId]));
        for (const item of plan.writes) {
          const data = { rootKeyId: item.rootKeyId, chainGeneration: item.generation };
          await tx.connectChainRoot.upsert({
            where: { userId: item.userId },
            create: { userId: item.userId, ...data },
            // The removed Passkey's key belongs to the old root only.
            update:
              known.get(item.userId) === item.rootKeyId
                ? data
                : { ...data, retiredPublicKey: null },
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
      return { ok: false, refusal: "chain_root_retry" };
    throw error;
  }
  if (result.refused.length) {
    console.error("connect chain roots refused", result.refused.length);
    await db.auditEvent.createMany({
      data: result.refused.map((refusal) => ({
        actorId: null,
        action: "connect.chain_roots.refused",
        targetType: "connect_chain_root",
        targetId: refusal.userId,
        outcome: "refused",
        detail: { refusal: refusal.error, userId: refusal.userId },
      })),
    });
  }
  return result;
}

const refusedSchema = z.object({
  userId: z.uuid(),
  error: z.enum(["chain_root_lower_generation", "chain_root_conflict"]),
});

export function registerChainRootsBridgeRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: CHAIN_ROOTS_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `Each user's current chain root (scope \`roster:write\`): \`{chainRoots: [{userId, rootKeyId, generation}]}\`, the full set or the changed ones. Stored as the latest per user; the generation only goes up. A user whose entry cannot be stored is refused by itself and the rest of the batch is stored: the answer is \`{stored, refused: [{userId, error}]}\`, with \`error\` \`chain_root_lower_generation\` (below the stored generation) or \`chain_root_conflict\` (another root at the same generation). Each refusal is audited. Served in the directory snapshot as \`chainRoots\`.`,
      request: { body: { content: { "application/json": { schema: chainRootsBodySchema } } } },
      responses: {
        200: {
          description: "Processed: the stored count and the refused users",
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
  app.post(CHAIN_ROOTS_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "roster:write");
    if ("response" in auth) return auth.response;
    const body = chainRootsBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const allowed = await take(deps.db, bridgeLimits.chainRoots);
    if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
    const result = await storeChainRoots(deps.db, body.data.chainRoots);
    if (!result.ok) return c.json({ error: result.refusal }, 503);
    return c.json({ stored: result.stored, refused: result.refused }, 200);
  });
}
