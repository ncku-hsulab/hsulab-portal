import type { Prisma } from "../../generated/prisma/client.ts";

/**
 * Fixed-window limits for the bridge, counted in Postgres so every API replica shares them.
 * `take` adds `amount` to the window and refuses when that would pass `limit`; a refusal adds
 * nothing. It is one statement, so concurrent callers (any replica, with or without a
 * transaction) never overshoot. Inside a transaction, a rolled-back request does not count.
 */

export type RateWindow = { key: string; windowMs: number; limit: number };
export type RateResult = { ok: true } | { ok: false; retryAfterSeconds: number };

export const bridgeLimits = {
  meshEdge: { key: "mesh-edge", windowMs: 60_000, limit: 120 },
  meshSigner: { key: "mesh-signer", windowMs: 60_000, limit: 120 },
  meshApproval: { key: "mesh-approval", windowMs: 60_000, limit: 120 },
  meshGroupApproval: { key: "mesh-group-approval", windowMs: 60_000, limit: 120 },
  /** P3: one request per 10 s. */
  notifyRequests: { key: "notify:requests", windowMs: 10_000, limit: 1 },
  /** P3: 2,000 events per hour. */
  notifyEvents: { key: "notify:events", windowMs: 3600_000, limit: 2000 },
  /** P4: one renewal per 60 s. */
  leaseRenewals: { key: "leases:renew", windowMs: 60_000, limit: 1 },
  /** P5: 60 machine events per minute in total, besides service sets. */
  machineEvents: { key: "machine-events", windowMs: 60_000, limit: 60 },
  /** P5 `machine.services_changed`: its own budget, so a resync of every machine fits. */
  machineServiceSets: { key: "machine-events:services", windowMs: 60_000, limit: 1000 },
  /** P8: machine changes for open pages; Connect sends at most one request a second. */
  machineChanges: { key: "machine-changes", windowMs: 60_000, limit: 600 },
  /** P10: device-key revocations, a few batches a minute (Connect sends changes, or the full set). */
  revocations: { key: "revocations", windowMs: 60_000, limit: 30 },
  /** Round 3: each user's current chain root, a few batches a minute (changes, or the full set). */
  chainRoots: { key: "chain-roots", windowMs: 60_000, limit: 30 },
  /** P1: unprompted full snapshots, once a minute. */
  snapshots: { key: "stream:snapshot", windowMs: 60_000, limit: 1 },
} as const satisfies Record<string, RateWindow>;

type Client = Pick<Prisma.TransactionClient, "$queryRaw">;

export async function take(
  tx: Client,
  window: RateWindow,
  amount = 1,
  now = new Date(),
): Promise<RateResult> {
  if (amount > window.limit)
    return { ok: false, retryAfterSeconds: Math.ceil(window.windowMs / 1000) };
  const since = new Date(now.getTime() - window.windowMs);
  // One statement: the row is locked from the conflict check to the write. A stale window
  // restarts at `now`; a full one is left as it is and returns no row.
  const taken = await tx.$queryRaw<{ count: number }[]>`
    INSERT INTO "ConnectBridgeRate" ("key", "windowStart", "count")
    VALUES (${window.key}, ${now}, ${amount})
    ON CONFLICT ("key") DO UPDATE SET
      "windowStart" = CASE WHEN "ConnectBridgeRate"."windowStart" <= ${since}
        THEN ${now} ELSE "ConnectBridgeRate"."windowStart" END,
      "count" = CASE WHEN "ConnectBridgeRate"."windowStart" <= ${since}
        THEN ${amount} ELSE "ConnectBridgeRate"."count" + ${amount} END
    WHERE "ConnectBridgeRate"."windowStart" <= ${since}
      OR "ConnectBridgeRate"."count" + ${amount} <= ${window.limit}
    RETURNING "count"`;
  if (taken.length) return { ok: true };
  const rows = await tx.$queryRaw<{ windowStart: Date }[]>`
    SELECT "windowStart" FROM "ConnectBridgeRate" WHERE "key" = ${window.key}`;
  const ends = (rows[0]?.windowStart.getTime() ?? now.getTime()) + window.windowMs;
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((ends - now.getTime()) / 1000)) };
}
