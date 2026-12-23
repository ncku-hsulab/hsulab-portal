/**
 * `value`, or `error` once `ms` have passed. The work itself goes on: with `shortCache`, the next
 * reader joins it instead of starting it again.
 */
export async function waitAtMost<T>(value: Promise<T>, ms: number, error: Error): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(error), ms);
  });
  try {
    return await Promise.race([value, late]);
  } finally {
    clearTimeout(timer);
  }
}

const CACHE_MS = 30_000;
const FAILURE_CACHE_MS = 10_000;

/** One shared answer per key for a short time; concurrent readers wait on the same request. */
export function shortCache<T>(
  now: () => number = Date.now,
  ttlMs = CACHE_MS,
  /** How long a failure is answered from memory; 0 lets the next reader ask again at once. */
  failureTtlMs = FAILURE_CACHE_MS,
) {
  const entries = new Map<string, { until: number; value: Promise<T> }>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const time = now();
    const hit = entries.get(key);
    if (hit && hit.until > time) return hit.value;
    for (const [entryKey, entry] of entries) if (entry.until <= time) entries.delete(entryKey);
    if (entries.size >= 200) entries.clear();
    const value = load();
    const entry = { until: time + ttlMs, value };
    entries.set(key, entry);
    value.catch(() => {
      entry.until = Math.min(entry.until, now() + failureTtlMs);
    });
    return value;
  };
}
