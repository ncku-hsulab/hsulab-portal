import type { Prisma } from "../../generated/prisma/client.ts";

/**
 * Fixed-window limits for the bridge, counted in Postgres so every API replica shares them.
 * `take` adds `amount` to the window and refuses when that would pass `limit`; a refusal adds
 * nothing. Call it inside the transaction that does the work, so a rolled-back request does
 * not count either.
 */

export type RateWindow = { key: string; windowMs: number; limit: number };
export type RateResult = { ok: true } | { ok: false; retryAfterSeconds: number };

export const bridgeLimits = {
  /** P3: one request per 10 s. */
  notifyRequests: { key: "notify:requests", windowMs: 10_000, limit: 1 },
  /** P3: 2,000 events per hour. */
  notifyEvents: { key: "notify:events", windowMs: 3600_000, limit: 2000 },
  /** P4: one renewal per 60 s. */
  leaseRenewals: { key: "leases:renew", windowMs: 60_000, limit: 1 },
  /** P5: 60 machine events per minute in total. */
  machineEvents: { key: "machine-events", windowMs: 60_000, limit: 60 },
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
  const since = new Date(now.getTime() - window.windowMs);
  // Locks the row for the rest of the transaction; a stale window restarts at `now`.
  const rows = await tx.$queryRaw<{ windowStart: Date; count: number }[]>`
    INSERT INTO "ConnectBridgeRate" ("key", "windowStart", "count")
    VALUES (${window.key}, ${now}, 0)
    ON CONFLICT ("key") DO UPDATE SET
      "windowStart" = CASE WHEN "ConnectBridgeRate"."windowStart" <= ${since}
        THEN ${now} ELSE "ConnectBridgeRate"."windowStart" END,
      "count" = CASE WHEN "ConnectBridgeRate"."windowStart" <= ${since}
        THEN 0 ELSE "ConnectBridgeRate"."count" END
    RETURNING "windowStart", "count"`;
  const row = rows[0]!;
  if (row.count + amount > window.limit) {
    const ends = row.windowStart.getTime() + window.windowMs;
    return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((ends - now.getTime()) / 1000)) };
  }
  await tx.$queryRaw`
    UPDATE "ConnectBridgeRate" SET "count" = "count" + ${amount} WHERE "key" = ${window.key}
    RETURNING "count"`;
  return { ok: true };
}
