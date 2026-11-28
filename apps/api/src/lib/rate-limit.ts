import { isIPv6 } from "node:net";

const MAX_KEYS = 10_000;

/**
 * A small fixed window per key, in this process's memory (each replica counts on its own).
 * When the table is full, expired windows go first and then the oldest, so flooding it with
 * new keys cannot reset the counters of a key that is still active.
 */
export function createRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { until: number; count: number }>();
  return (key: string, now = Date.now()): boolean => {
    const entry = hits.get(key);
    if (!entry || entry.until <= now) {
      if (entry) hits.delete(key);
      if (hits.size >= MAX_KEYS) {
        for (const [stale, window] of hits) if (window.until <= now) hits.delete(stale);
        for (const oldest of hits.keys()) {
          if (hits.size < MAX_KEYS) break;
          hits.delete(oldest);
        }
      }
      hits.set(key, { until: now + windowMs, count: 1 });
      return false;
    }
    entry.count++;
    return entry.count > limit;
  };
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
