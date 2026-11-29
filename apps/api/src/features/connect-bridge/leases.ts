import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Db } from "../../lib/db.ts";
import { TEMPORARY_LEASE_MS } from "../app-routes/leases.ts";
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
 * P4: Connect renews the leases of TEMPORARY routes whose holder is connected, in one batch a
 * minute. Anything else is ignored: persistent routes never depend on a renewal, and a lease
 * that already ran out is not revived (the expiry job deletes it).
 */

export const RENEW_PATH = "/api/v1/connect-bridge/leases/renew";
export const MAX_RENEW_IDS = 1000;

export const renewBodySchema = z
  .object({ routeIds: z.array(z.uuid()).max(MAX_RENEW_IDS) })
  .strict()
  .openapi("ConnectLeaseRenewal");
const renewResultSchema = z
  .object({
    renewed: z.array(z.uuid()),
    /** Not TEMPORARY, already expired, or unknown. */
    ignored: z.array(z.uuid()),
    expiresAt: z.iso.datetime(),
  })
  .openapi("ConnectLeaseRenewalResult");
export type RenewResult = z.infer<typeof renewResultSchema>;

class Limited extends Error {
  readonly retryAfterSeconds: number;
  constructor(seconds: number) {
    super("rate_limited");
    this.retryAfterSeconds = seconds;
  }
}

export async function renewLeases(
  db: Db,
  routeIds: readonly string[],
  now = new Date(),
): Promise<RenewResult | { retryAfterSeconds: number }> {
  const ids = [...new Set(routeIds)];
  const expiresAt = new Date(now.getTime() + TEMPORARY_LEASE_MS);
  try {
    return await db.$transaction(async (tx) => {
      const allowed = await take(tx, bridgeLimits.leaseRenewals, 1, now);
      if (!allowed.ok) throw new Limited(allowed.retryAfterSeconds);
      const live = ids.length
        ? await tx.appRoute.findMany({
            where: { id: { in: ids }, leaseKind: "TEMPORARY", leaseExpiresAt: { gte: now } },
            select: { id: true },
          })
        : [];
      const renewed = live.map((row) => row.id);
      if (renewed.length)
        await tx.appRoute.updateMany({
          where: { id: { in: renewed }, leaseKind: "TEMPORARY", leaseExpiresAt: { gte: now } },
          data: { leaseExpiresAt: expiresAt, lastSeenAt: now },
        });
      const kept = new Set(renewed);
      return {
        renewed: renewed.sort(),
        ignored: ids.filter((id) => !kept.has(id)).sort(),
        expiresAt: expiresAt.toISOString(),
      };
    });
  } catch (error) {
    if (error instanceof Limited) return { retryAfterSeconds: error.retryAfterSeconds };
    throw error;
  }
}

export function registerLeaseRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: RENEW_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `P4. Extends TEMPORARY route leases by ${TEMPORARY_LEASE_MS / 1000} s (scope \`leases:write\`): one request per 60 s, at most ${MAX_RENEW_IDS} route IDs. Other IDs are ignored; an expired lease is not revived.`,
      request: { body: { content: { "application/json": { schema: renewBodySchema } } } },
      responses: {
        200: {
          description: "Renewed",
          content: { "application/json": { schema: renewResultSchema } },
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
          description: "Bridge not configured",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
      },
    }),
  );
  app.post(RENEW_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "leases:write");
    if ("response" in auth) return auth.response;
    const parsed = renewBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const result = await renewLeases(deps.db, parsed.data.routeIds);
    if ("retryAfterSeconds" in result) return rateLimited(c, result.retryAfterSeconds);
    return c.json(result, 200);
  });
}
