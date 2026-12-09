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
 * `revocations: [{keyId, chainSeq, headHash, envelope?}]`, which hsulabd reads. The store only lowers a
 * key's position and never deletes a row (ConnectKeyRevocation triggers). Portal does not verify the
 * envelopes: hsulabd does, and an unsigned revocation counts as served.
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
    envelope: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().min(1).max(100).optional(),
  })
  .strict();

export const revocationsBodySchema = z
  .object({ revocations: z.array(revocationItemSchema).min(1).max(MAX_REVOCATIONS) })
  .strict()
  .openapi("ConnectRevocationsBatch");

export type RevocationItem = z.infer<typeof revocationItemSchema>;
export type StoredKeyPosition = { keyId: string; userId: string; chainSeq: number };

export type RevocationPlan =
  | { ok: true; writes: RevocationItem[] }
  | { ok: false; refusal: "revocation_user_conflict"; keyId: string };

/**
 * Which rows to write. Each key keeps its lowest position: an incoming position is written when the key
 * is new or lower than the stored one; a higher or equal one changes nothing. A key that names another
 * user than the stored row refuses the whole batch. Within the batch the lowest position per key wins.
 */
export function planRevocations(
  stored: readonly StoredKeyPosition[],
  incoming: readonly RevocationItem[],
): RevocationPlan {
  const known = new Map(stored.map((row) => [row.keyId, row]));
  const best = new Map<string, RevocationItem>();
  for (const item of incoming) {
    const seen = best.get(item.keyId);
    if (seen && seen.userId !== item.userId)
      return { ok: false, refusal: "revocation_user_conflict", keyId: item.keyId };
    if (!seen || item.chainSeq < seen.chainSeq) best.set(item.keyId, item);
  }
  const writes: RevocationItem[] = [];
  for (const item of best.values()) {
    const row = known.get(item.keyId);
    if (row && row.userId !== item.userId)
      return { ok: false, refusal: "revocation_user_conflict", keyId: item.keyId };
    if (!row || item.chainSeq < row.chainSeq) writes.push(item);
  }
  return { ok: true, writes: writes.sort((a, b) => a.keyId.localeCompare(b.keyId)) };
}

export type RevocationStoreResult =
  | { ok: true; stored: number }
  | { ok: false; refusal: "revocation_user_conflict" | "revocation_conflict"; keyId?: string };

/** Stores the batch in one serializable transaction and bumps the directory generation when it changed. */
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
        if (!plan.ok) return plan;
        for (const item of plan.writes) {
          const data = {
            userId: item.userId,
            chainSeq: item.chainSeq,
            headHash: item.headHash,
            envelope:
              item.envelope === undefined
                ? Prisma.DbNull
                : (item.envelope as Prisma.InputJsonValue),
            reason: item.reason ?? null,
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
        return { ok: true as const, stored: plan.writes.length };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (isTransactionWriteConflict(error) || (error as { code?: string }).code === "P2002")
      result = { ok: false, refusal: "revocation_conflict" };
    else throw error;
  }
  if (!result.ok) {
    console.error("connect revocations refused", result.refusal, result.keyId ?? "");
    await db.auditEvent.create({
      data: {
        actorId: null,
        action: "connect.revocations.refused",
        targetType: "connect_revocation",
        targetId: result.keyId ?? null,
        outcome: "refused",
        detail: { refusal: result.refusal, keyId: result.keyId ?? null },
      },
    });
  }
  return result;
}

export function registerRevocationsBridgeRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: REVOCATIONS_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `P10. Device-key revocations (scope \`roster:write\`): the revocations Connect knows, as {userId, keyId, chainSeq, headHash, envelope?, reason?}, the full set or the changed ones. Stored as the lowest position per key; a position is never raised and a row is never deleted. Portal serves them in the directory snapshot as \`revocations\` and does not verify the envelopes. 409 \`revocation_user_conflict\` when a key names another user than before.`,
      request: { body: { content: { "application/json": { schema: revocationsBodySchema } } } },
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
          description: "Conflicts with the stored revocations",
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
  app.post(REVOCATIONS_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "roster:write");
    if ("response" in auth) return auth.response;
    const body = revocationsBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    for (const item of body.data.revocations) {
      if (item.envelope && JSON.stringify(item.envelope).length > MAX_ENVELOPE_BYTES)
        return c.json({ error: "invalid_request" }, 400);
    }
    const allowed = await take(deps.db, bridgeLimits.revocations);
    if (!allowed.ok) return rateLimited(c, allowed.retryAfterSeconds);
    const result = await storeRevocations(deps.db, body.data.revocations);
    if (!result.ok) return c.json({ error: result.refusal }, 409);
    return c.json({ stored: result.stored }, 200);
  });
}
