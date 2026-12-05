import pg from "pg";

/** The channel the gateway triggers notify on; the payload is a topic name, never data. */
export const GATEWAY_CHANNEL = "hsulab_gateway";

/** What a generation watcher needs from a listener. */
export type ChangeSource = {
  /** True while the LISTEN connection is up, so notifications can be trusted to arrive. */
  readonly listening: boolean;
  /**
   * Calls `wake` on every notification for `topic`, and whenever the connection comes or goes:
   * a notification may have been missed then, and the watcher's poll interval changes.
   */
  subscribe(topic: string, wake: () => void): () => void;
};

type ListenerOptions = {
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** A dead TCP peer can look connected for minutes; a failed round trip ends it sooner. */
  heartbeatMs?: number;
  log?: (line: string) => void;
};

/**
 * One LISTEN connection per process, outside Prisma's pool (a pooled connection would be handed
 * to queries and lose the LISTEN). Each replica listens on its own, so every replica wakes.
 * It reconnects with backoff; while it is down, watchers fall back to polling.
 */
export class ChangeListener implements ChangeSource {
  private readonly url: string;
  private readonly channel: string;
  private readonly options: Required<ListenerOptions>;
  private readonly topics = new Map<string, Set<() => void>>();
  private client: pg.Client | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private backoffMs: number;
  private stopped = true;
  private up = false;
  private warned = false;
  constructor(url: string, channel = GATEWAY_CHANNEL, options: ListenerOptions = {}) {
    this.url = url;
    this.channel = channel;
    this.options = {
      minBackoffMs: 500,
      maxBackoffMs: 30_000,
      heartbeatMs: 30_000,
      log: (line) => process.stderr.write(`${line}\n`),
      ...options,
    };
    this.backoffMs = this.options.minBackoffMs;
  }
  get listening(): boolean {
    return this.up;
  }
  subscribe(topic: string, wake: () => void): () => void {
    const set = this.topics.get(topic) ?? new Set();
    set.add(wake);
    this.topics.set(topic, set);
    return () => set.delete(wake);
  }
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    await this.drop();
  }
  private async connect() {
    this.retry = null;
    if (this.stopped) return;
    const client = new pg.Client({
      connectionString: this.url,
      keepAlive: true,
      query_timeout: 10_000,
      application_name: "portal-change-listener",
    });
    this.client = client;
    client.on("notification", (message) => {
      if (message.channel === this.channel && message.payload) this.dispatch(message.payload);
    });
    client.on("error", (error) => this.lost(client, error));
    client.on("end", () => this.lost(client, new Error("connection ended")));
    try {
      await client.connect();
      await client.query(`LISTEN ${pg.escapeIdentifier(this.channel)}`);
    } catch (error) {
      this.lost(client, error);
      return;
    }
    if (this.client !== client || this.stopped) return;
    this.up = true;
    this.backoffMs = this.options.minBackoffMs;
    if (this.warned) this.options.log("Change listener is back; agents wake on notifications.");
    this.warned = false;
    this.heartbeat = setInterval(() => {
      client.query("SELECT 1").catch((error: unknown) => this.lost(client, error));
    }, this.options.heartbeatMs);
    this.heartbeat.unref();
    this.wakeAll();
  }
  private lost(client: pg.Client, error: unknown) {
    if (this.client !== client) return;
    const wasUp = this.up;
    void this.drop();
    if (this.stopped) return;
    if (!this.warned)
      this.options.log(
        `Change listener lost its connection (${error instanceof Error ? error.message : String(error)}); polling until it is back.`,
      );
    this.warned = true;
    const delay = this.backoffMs * (0.75 + Math.random() * 0.5);
    this.backoffMs = Math.min(this.backoffMs * 2, this.options.maxBackoffMs);
    this.retry = setTimeout(() => void this.connect(), delay);
    this.retry.unref();
    if (wasUp) this.wakeAll();
  }
  private async drop() {
    const client = this.client;
    this.client = null;
    this.up = false;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    if (!client) return;
    client.removeAllListeners("notification");
    // `end` can still emit errors on a broken socket; nothing is listening for them otherwise.
    client.removeAllListeners("error");
    client.removeAllListeners("end");
    client.on("error", () => undefined);
    await client.end().catch(() => undefined);
  }
  private dispatch(topic: string) {
    for (const wake of this.topics.get(topic) ?? []) wake();
  }
  private wakeAll() {
    for (const set of this.topics.values()) for (const wake of set) wake();
  }
}
