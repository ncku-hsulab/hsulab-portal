import { createHash } from "node:crypto";
import { isIPv6 } from "node:net";
import type { Prisma } from "../generated/prisma/client.ts";
import type { Db } from "./db.ts";

type Client = Db | Prisma.TransactionClient;

/** A named budget: at most `limit` hits per subject in each window of `windowMs`. */
export type RateLimit = { name: string; limit: number; windowMs: number };

export const rateLimit = (name: string, limit: number, windowMs: number): RateLimit => ({
  name,
  limit,
  windowMs,
});

/** Long subjects are hashed so the key always fits; short ones stay readable. */
function bucketKey(rule: RateLimit, subject: string): string {
  const key = `${rule.name}:${subject}`;
  return key.length <= 200
    ? key
    : `${rule.name}:#${createHash("sha256").update(subject).digest("hex")}`;
}

/** One counted hit: how many the subject has used in this window, and when it resets. */
export type Hit = { count: number; limited: boolean; retryAfter: number };

/**
 * Counts one hit and says whether the subject is now over its limit, and for how many seconds
 * (`Retry-After`). A fixed window per subject in PostgreSQL, so every replica shares it: one
 * atomic upsert, no lock to take. Inside a transaction (pass `tx`) the hit rolls back with it.
 */
export async function takeHit(client: Client, rule: RateLimit, subject: string): Promise<Hit> {
  const key = bucketKey(rule, subject);
  const [row] = await client.$queryRaw<{ count: number; wait?: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "windowEnd")
    VALUES (${key}, 1, now() + ${rule.windowMs}::int * interval '1 millisecond')
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."windowEnd" <= now() THEN 1
                     ELSE "RateLimitBucket"."count" + 1 END,
      "windowEnd" = CASE WHEN "RateLimitBucket"."windowEnd" <= now()
                         THEN now() + ${rule.windowMs}::int * interval '1 millisecond'
                         ELSE "RateLimitBucket"."windowEnd" END
    RETURNING "count", CEIL(EXTRACT(EPOCH FROM ("windowEnd" - now())))::int AS "wait"`;
  const count = row?.count ?? 0;
  const wait = typeof row?.wait === "number" ? row.wait : Math.ceil(rule.windowMs / 1000);
  return { count, limited: count > rule.limit, retryAfter: Math.max(1, wait) };
}

/** `takeHit`, when only "over the limit?" matters. */
export async function overLimit(
  client: Client,
  rule: RateLimit,
  subject: string,
): Promise<boolean> {
  return (await takeHit(client, rule, subject)).limited;
}

/**
 * The same fixed window in this process only: for cheap, generous budgets (reads) where a
 * database write per request is not worth it. With several replicas each counts its own share,
 * so the effective limit is per replica.
 */
export function memoryLimiter(maxKeys = 50_000) {
  const buckets = new Map<string, { count: number; end: number }>();
  return (rule: RateLimit, subject: string, now = Date.now()): Hit => {
    const key = `${rule.name}:${subject}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.end <= now) {
      if (buckets.size >= maxKeys)
        for (const [stale, value] of buckets) if (value.end <= now) buckets.delete(stale);
      // Still full of live windows: forget the oldest rather than grow without bound.
      if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value as string);
      bucket = { count: 0, end: now + rule.windowMs };
      buckets.set(key, bucket);
    }
    bucket.count++;
    return {
      count: bucket.count,
      limited: bucket.count > rule.limit,
      retryAfter: Math.max(1, Math.ceil((bucket.end - now) / 1000)),
    };
  };
}

/** Hits counted in the subject's current window, without adding one. */
export async function hitsSoFar(client: Client, rule: RateLimit, subject: string): Promise<number> {
  const [row] = await client.$queryRaw<{ count: number }[]>`
    SELECT "count" FROM "RateLimitBucket"
    WHERE "key" = ${bucketKey(rule, subject)} AND "windowEnd" > now()`;
  return row?.count ?? 0;
}

/** Limiter key for a visitor: IPv6 counts per /64, which one subscriber usually holds whole. */
export function sourceKey(address: string | null): string {
  if (!address) return "direct";
  if (!isIPv6(address)) return address;
  const [head = "", tail = ""] = address.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = address.includes("::")
    ? [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right]
    : left;
  return `${groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group || "0", 16).toString(16))
    .join(":")}::/64`;
}
