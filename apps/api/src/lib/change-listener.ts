/** The channel the gateway triggers notify on; the payload is a topic name, never data. */
export const GATEWAY_CHANNEL = "hsulab_gateway";

/**
 * What a generation watcher needs from the process's listener (`PgBus.changes(channel)` in
 * `lib/realtime/bus.ts`).
 */
export type ChangeSource = {
  /** True while the LISTEN connection is up, so notifications can be trusted to arrive. */
  readonly listening: boolean;
  /**
   * Calls `wake` on every notification for `topic`, and whenever the connection comes or goes:
   * a notification may have been missed then, and the watcher's poll interval changes.
   */
  subscribe(topic: string, wake: () => void): () => void;
};
