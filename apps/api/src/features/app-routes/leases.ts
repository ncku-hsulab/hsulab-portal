import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";
import { commitRemoval, reconcileConfig } from "./route-changes.ts";
import { deleteApplicationRecord } from "./sso-link.ts";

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
 * administrator, the owner its deletion recorded, or someone holding the owning role it
 * recorded, so ids reveal nothing to others.
 */
export async function goneReason(
  db: Db,
  routeId: string,
  viewer: { userId: string; isAdmin: boolean; roles: readonly string[] },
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
  const detail = event.detail as { ownerId?: unknown; ownerRoleKey?: unknown } | null;
  const owner =
    detail?.ownerId === viewer.userId ||
    (typeof detail?.ownerRoleKey === "string" && viewer.roles.includes(detail.ownerRoleKey));
  if (!viewer.isAdmin && !owner) return null;
  return event.action === "app_route.lease_expired" ? "lease_expired" : "deleted";
}

/**
 * Deletes temporary routes whose lease ran out, each in its own transaction that also compiles
 * the gateway configuration without it. Returns their ids.
 */
export async function deleteExpiredLeases(
  db: Db,
  config: Config,
  now = new Date(),
): Promise<string[]> {
  const expired = await db.appRoute.findMany({
    where: { leaseKind: "TEMPORARY", leaseExpiresAt: { lt: now } },
    select: { id: true },
    take: 100,
  });
  const removed: string[] = [];
  for (const { id } of expired) {
    const { result: done } = await commitRemoval(db, config, null, async (tx) => {
      // Rechecked inside the transaction: a heartbeat may have extended it meanwhile.
      const route = await tx.appRoute.findFirst({
        where: { id, leaseKind: "TEMPORARY", leaseExpiresAt: { lt: now } },
        include: { application: { include: { ownerRole: { select: { key: true } } } } },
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
            ownerRoleKey: route.application.ownerRole?.key ?? null,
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
 * Every 30 s: delete expired temporary routes, then compile the configuration once more. That
 * second compile is a no-op unless something is still unapplied: a deletion whose compile
 * failed, or a deployment setting (suffix, upstream policy) that changed with a release.
 */
export function startLeaseExpiry(
  db: Db,
  config: Config,
  coordination?: JobCoordination,
): ScheduledJob {
  return every(
    "App route leases and gateway configuration",
    EXPIRY_INTERVAL_MS,
    async () => {
      const removed = await deleteExpiredLeases(db, config);
      const compiled = await reconcileConfig(db, config);
      if (removed.length || compiled?.signed)
        process.stdout.write(
          `App route leases: ${removed.length} expired${compiled?.signed ? `, configuration v${compiled.version}` : ""}.\n`,
        );
    },
    { initialDelayMs: 15_000, ...exclusive(coordination) },
  );
}
