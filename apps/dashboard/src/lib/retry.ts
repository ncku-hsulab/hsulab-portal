/**
 * Runs `action`, and again while it fails for a reason that passes by itself (`passes`): every
 * `everyMs`, for up to `forMs`. Then its last failure is thrown.
 */
export async function retryWhile<T>(
  passes: (failure: unknown) => boolean,
  action: () => Promise<T>,
  { everyMs = 1_000, forMs = 10_000 }: { everyMs?: number; forMs?: number } = {},
): Promise<T> {
  const until = Date.now() + forMs;
  for (;;) {
    try {
      return await action();
    } catch (failure) {
      if (!passes(failure) || Date.now() + everyMs > until) throw failure;
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
  }
}
