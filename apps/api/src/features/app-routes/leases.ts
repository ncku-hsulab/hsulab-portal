import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { every, type ScheduledJob } from "../../lib/schedule.ts";
import { canonicalJson, signConfig } from "./gateway-config.ts";
import { deleteApplicationRecord } from "./sso-link.ts";
import { latestPublished, nextConfig } from "./store.ts";

/** A temporary route lives this long after its last heartbeat (the CLI beats every 30 s). */
export const TEMPORARY_LEASE_MS = 120_000;
/** How often expired temporary routes are looked for. */
const EXPIRY_INTERVAL_MS = 30_000;

export type LeaseKind = "TEMPORARY" | "SERVICE";

/** Columns for a new route created with `lease`. */
export function leaseColumns(
  lease: "temporary" | "service" | undefined,
  device: string | undefined,
  now = new Date(),
) {
  if (!lease) return {};
  const kind: LeaseKind = lease === "temporary" ? "TEMPORARY" : "SERVICE";
  return {
    leaseKind: kind,
    leaseExpiresAt: kind === "TEMPORARY" ? new Date(now.getTime() + TEMPORARY_LEASE_MS) : null,
    lastSeenAt: now,
    leaseDevice: device ?? null,
  };
}

/**
 * Why a route id that no longer exists is gone, for a heartbeat: answered only to an
 * administrator or to the owner its deletion recorded, so ids reveal nothing to others.
 */
export async function goneReason(
  db: Db,
  routeId: string,
  viewer: { userId: string; isAdmin: boolean },
): Promise<"deleted" | "lease_expired" | null> {
  const event = await db.auditEvent.findFirst({
    where: {
      targetType: "app_route",
      targetId: routeId,
      action: { in: ["app_route.delete", "app_route.lease_expired"] },
    },
    orderBy: { createdAt: "desc" },
    select: { action: true, detail: true },
  });
  if (!event) return null;
  const detail = event.detail as { ownerId?: unknown } | null;
  if (!viewer.isAdmin && detail?.ownerId !== viewer.userId) return null;
  return event.action === "app_route.lease_expired" ? "lease_expired" : "deleted";
}

/**
 * Publishes the removal of leased routes that are deleted but still served, and nothing else:
 * the last published configuration minus those routes. Other people's unpublished changes
 * stay unpublished, so this never needs anyone's approval. Returns the new version, or null
 * when nothing needed removing (or the gateway is not configured).
 */
export async function publishLeaseRemovals(db: Db, config: Config): Promise<number | null> {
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
              await tx.appRoute.findMany({
                where: { id: { in: servedIds } },
                select: { id: true },
              })
            ).map((route) => route.id),
          );
          const missing = servedIds.filter((id) => !live.has(id));
          if (!missing.length) return null;
          const deletions = await tx.auditEvent.findMany({
            where: {
              targetType: "app_route",
              targetId: { in: missing },
              action: { in: ["app_route.delete", "app_route.lease_expired"] },
            },
            select: { targetId: true, detail: true },
          });
          const leased = new Set(
            deletions
              .filter((event) => {
                const detail = event.detail as { lease?: unknown } | null;
                return typeof detail?.lease === "string";
              })
              .map((event) => event.targetId),
          );
          if (!leased.size) return null;
          const { suffix, internalSuffix, networks, allowAnyUpstream } = latest.config;
          const version = latest.version + 1;
          const body = canonicalJson(
            nextConfig(
              {
                suffix,
                ...(internalSuffix !== undefined ? { internalSuffix } : {}),
                networks,
                allowAnyUpstream,
                routes: latest.config.routes.filter((route) => !leased.has(route.id)),
              },
              version,
              config.GATEWAY_BLOCKED_CIDRS,
            ),
          );
          await tx.gatewayConfigVersion.create({
            data: { version, body, signature: signConfig(body, signingKey), publishedBy: null },
          });
          await tx.auditEvent.create({
            data: {
              action: "gateway.publish",
              targetType: "gateway_config",
              targetId: String(version),
              outcome: "success",
              detail: { removedLeases: [...leased].filter((id) => id !== null) },
            },
          });
          return version;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (!isTransactionWriteConflict(error)) throw error;
    }
  }
  return null;
}

/** Deletes temporary routes whose lease ran out; returns their ids. */
export async function deleteExpiredLeases(db: Db, now = new Date()): Promise<string[]> {
  const expired = await db.appRoute.findMany({
    where: { leaseKind: "TEMPORARY", leaseExpiresAt: { lt: now } },
    select: { id: true },
    take: 100,
  });
  const removed: string[] = [];
  for (const { id } of expired) {
    const done = await db.$transaction(async (tx) => {
      // Rechecked inside the transaction: a heartbeat may have extended it meanwhile.
      const route = await tx.appRoute.findFirst({
        where: { id, leaseKind: "TEMPORARY", leaseExpiresAt: { lt: now } },
        include: { application: true },
      });
      if (!route) return false;
      await tx.appRoute.delete({ where: { id } });
      await deleteApplicationRecord(tx, route.application);
      await tx.auditEvent.create({
        data: {
          action: "app_route.lease_expired",
          targetType: "app_route",
          targetId: id,
          outcome: "success",
          detail: {
            hostname: route.hostnameLabel,
            ownerId: route.application.ownerId,
            lease: "TEMPORARY",
            device: route.leaseDevice,
            lastSeenAt: route.lastSeenAt?.toISOString() ?? null,
          },
        },
      });
      return true;
    });
    if (done) removed.push(id);
  }
  return removed;
}

/**
 * Every 30 s: delete expired temporary routes, then publish the removal of any deleted leased
 * route the gateway still serves (also retrying removals a CLI's delete could not publish).
 */
export function startLeaseExpiry(db: Db, config: Config): ScheduledJob {
  return every(
    "App route leases",
    EXPIRY_INTERVAL_MS,
    async () => {
      const removed = await deleteExpiredLeases(db);
      const version = await publishLeaseRemovals(db, config);
      if (removed.length || version)
        process.stdout.write(
          `App route leases: ${removed.length} expired${version ? `, published v${version}` : ""}.\n`,
        );
    },
    { initialDelayMs: 15_000 },
  );
}
