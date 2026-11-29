import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { canonicalJson, signConfig } from "./gateway-config.ts";
import { latestPublished, nextConfig } from "./store.ts";

/** Audit actions that record a route's deletion. */
export const ROUTE_DELETED_ACTIONS = ["app_route.delete", "app_route.lease_expired"];

/**
 * Deleting a route takes effect at once: this publishes the last published configuration minus
 * every route that was deleted (recorded in the audit log) but is still served, and nothing
 * else. Other pending changes, including other people's, stay unpublished, so no approval is
 * needed. Returns the new version and the removed route ids, or null when nothing needed
 * removing (or the gateway is not configured).
 */
export async function publishRouteRemovals(
  db: Db,
  config: Config,
  actorId: string | null = null,
): Promise<{ version: number; removed: string[] } | null> {
  const signingKey = config.GATEWAY_CONFIG_SIGNING_KEY;
  if (!signingKey) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          const latest = await latestPublished(tx);
          if (!latest) return null;
          const servedIds = latest.config.routes.map((route) => route.id);
          const live = new Set(
            (
              await tx.appRoute.findMany({ where: { id: { in: servedIds } }, select: { id: true } })
            ).map((route) => route.id),
          );
          const missing = servedIds.filter((id) => !live.has(id));
          if (!missing.length) return null;
          // Only routes whose deletion is recorded; anything else missing is left to a full publish.
          const deleted = new Set(
            (
              await tx.auditEvent.findMany({
                where: {
                  targetType: "app_route",
                  targetId: { in: missing },
                  action: { in: ROUTE_DELETED_ACTIONS },
                },
                select: { targetId: true },
              })
            ).flatMap((event) => (event.targetId ? [event.targetId] : [])),
          );
          if (!deleted.size) return null;
          const { suffix, internalSuffix, networks, allowAnyUpstream } = latest.config;
          const version = latest.version + 1;
          const body = canonicalJson(
            nextConfig(
              {
                suffix,
                ...(internalSuffix !== undefined ? { internalSuffix } : {}),
                networks,
                allowAnyUpstream,
                routes: latest.config.routes.filter((route) => !deleted.has(route.id)),
              },
              version,
              config.GATEWAY_BLOCKED_CIDRS,
            ),
          );
          await tx.gatewayConfigVersion.create({
            data: { version, body, signature: signConfig(body, signingKey), publishedBy: actorId },
          });
          await tx.auditEvent.create({
            data: {
              actorId,
              action: "gateway.publish",
              targetType: "gateway_config",
              targetId: String(version),
              outcome: "success",
              detail: { removedRoutes: [...deleted] },
            },
          });
          return { version, removed: [...deleted] };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (!isTransactionWriteConflict(error)) throw error;
    }
  }
  return null;
}

/** Whether the last published configuration still serves this route. */
export async function stillServed(db: Db, routeId: string): Promise<boolean> {
  const latest = await latestPublished(db);
  return Boolean(latest?.config.routes.some((route) => route.id === routeId));
}

/**
 * Publishes a deletion right after it is committed. Failures are left to the lease job, which
 * retries every 30 s; the answer says whether the gateway still serves the route.
 */
export async function publishDeletion(db: Db, config: Config, routeId: string, actorId: string) {
  const published = await publishRouteRemovals(db, config, actorId).catch(() => null);
  return {
    gatewayVersion: published?.version ?? null,
    removalPending: await stillServed(db, routeId).catch(() => true),
  };
}
