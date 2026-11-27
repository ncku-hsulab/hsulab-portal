/**
 * A background job that runs every `intervalMs`, never overlapping itself. `wake()` runs it
 * soon instead of waiting for the next interval (coalesced while a run is in progress), and
 * `stop()` cancels the timer and waits for a run in progress. Failures are logged by name and
 * error class only: job errors may carry upstream text that must not reach logs.
 */
export type ScheduledJob = { wake(): void; stop(): Promise<void> };

export function every(
  name: string,
  intervalMs: number,
  run: () => Promise<void>,
  { initialDelayMs = 0 }: { initialDelayMs?: number } = {},
): ScheduledJob {
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<void> | undefined;
  let again = false;
  let stopped = false;

  const schedule = (delay: number) => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(tick, delay);
    timer.unref();
  };
  function tick() {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = run()
      .catch((error: unknown) => {
        const kind = error instanceof Error ? error.name : typeof error;
        process.stderr.write(`${name} failed (${kind}).\n`);
      })
      .finally(() => {
        running = undefined;
        if (again) {
          again = false;
          schedule(0);
        } else schedule(intervalMs);
      });
  }
  schedule(initialDelayMs);
  return {
    wake() {
      if (running) again = true;
      else schedule(0);
    },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
