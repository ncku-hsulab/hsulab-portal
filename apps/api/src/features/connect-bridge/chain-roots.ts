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
 * goes up: a lower one, or the same one with another root, is refused and nothing in the batch is stored.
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

export type ChainRootPlan =
  | { ok: true; writes: ChainRootItem[] }
  | { ok: false; refusal: "chain_root_lower_generation" | "chain_root_conflict"; userId: string };

/**
 * Which rows to write. Within the batch the highest generation per user is the one considered; a user
 * with two roots at the same generation is a conflict. Against the stored row: a higher generation is
 * written, the same generation with the same root is a no-op, the same generation with another root is
 * a conflict, and a lower generation is refused. One refusal refuses the whole batch.
 */
export function planChainRoots(
  stored: readonly StoredChainRoot[],
  incoming: readonly ChainRootItem[],
): ChainRootPlan {
  const best = new Map<string, ChainRootItem>();
  for (const item of incoming) {
    const seen = best.get(item.userId);
    if (!seen || item.generation > seen.generation) best.set(item.userId, item);
    else if (item.generation === seen.generation && item.rootKeyId !== seen.rootKeyId)
      return { ok: false, refusal: "chain_root_conflict", userId: item.userId };
  }
  const known = new Map(stored.map((row) => [row.userId, row]));
  const writes: ChainRootItem[] = [];
  for (const item of [...best.values()].sort((a, b) => a.userId.localeCompare(b.userId))) {
    const row = known.get(item.userId);
    if (!row || item.generation > row.chainGeneration) writes.push(item);
    else if (item.generation < row.chainGeneration)
      return { ok: false, refusal: "chain_root_lower_generation", userId: item.userId };
    else if (item.rootKeyId !== row.rootKeyId)
      return { ok: false, refusal: "chain_root_conflict", userId: item.userId };
  }
  return { ok: true, writes };
}

export type ChainRootStoreResult =
  | { ok: true; stored: number }
  | {
      ok: false;
      refusal: "chain_root_lower_generation" | "chain_root_conflict" | "chain_root_retry";
      userId?: string;
    };

/** Stores the batch in one serializable transaction; the directory generation moves when it changed. */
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
        if (!plan.ok) return plan;
        for (const item of plan.writes) {
          const data = { rootKeyId: item.rootKeyId, chainGeneration: item.generation };
          await tx.connectChainRoot.upsert({
            where: { userId: item.userId },
            create: { userId: item.userId, ...data },
            update: data,
          });
        }
        if (plan.writes.length) {
          await tx.connectDirectoryState.update({
            where: { id: 1 },
            data: { generation: { increment: 1 } },
          });
        }
        return { ok: true as const, stored: plan.writes.length };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (isTransactionWriteConflict(error) || (error as { code?: string }).code === "P2002")
      result = { ok: false, refusal: "chain_root_retry" };
    else throw error;
  }
  if (!result.ok && result.refusal !== "chain_root_retry") {
    console.error("connect chain roots refused", result.refusal, result.userId ?? "");
    await db.auditEvent.create({
      data: {
        actorId: null,
        action: "connect.chain_roots.refused",
        targetType: "connect_chain_root",
        targetId: result.userId ?? null,
        outcome: "refused",
        detail: { refusal: result.refusal, userId: result.userId ?? null },
      },
    });
  }
  return result;
}

export function registerChainRootsBridgeRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: CHAIN_ROOTS_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `Each user's current chain root (scope \`roster:write\`): \`{chainRoots: [{userId, rootKeyId, generation}]}\`, the full set or the changed ones. Stored as the latest per user; the generation only goes up. 409 \`chain_root_lower_generation\` when a user's generation is below the stored one, and \`chain_root_conflict\` for another root at the same generation; the whole batch is then refused. Served in the directory snapshot as \`chainRoots\`.`,
      request: { body: { content: { "application/json": { schema: chainRootsBodySchema } } } },
      responses: {
        200: {
          description: "Stored (or already known)",
          content: {
            "application/json": { schema: z.object({ stored: z.number().int() }) },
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
        409: {
          description: "Conflicts with the stored chain roots",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        429: {
          description: "Limit reached",
          content: { "application/json": { schema: bridgeRateLimitedSchema } },
        },
        503: {
          description: "Bridge not configured",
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
    if (!result.ok) {
      const status = result.refusal === "chain_root_retry" ? 503 : 409;
      return c.json({ error: result.refusal }, status);
    }
    return c.json({ stored: result.stored }, 200);
  });
}
