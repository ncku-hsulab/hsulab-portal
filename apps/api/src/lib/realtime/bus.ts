import pg from "pg";
import type { ChangeSource } from "../change-listener.ts";
import type { JobLocks } from "../schedule.ts";

/** Called with each notification's payload on a channel. */
export type ChannelHandler = (payload: string) => void;

/** What subscribers need from the bus: notifications per channel and the connection's state. */
export interface NotificationBus {
  /** True while the LISTEN connection is up, so notifications can be trusted to arrive. */
  readonly listening: boolean;
  /** Every notification on `channel`; returns the unsubscribe function. */
  subscribe(channel: string, handler: ChannelHandler): () => void;
  /**
   * Called whenever the connection comes or goes: notifications may have been missed in
   * between, so subscribers catch up (and pollers change their interval).
   */
  onConnectionChange(handler: (listening: boolean) => void): () => void;
  /** One channel seen as topics, for the generation watchers. */
  changes(channel: string): ChangeSource;
}

type BusOptions = {
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** A dead TCP peer can look connected for minutes; a failed round trip ends it sooner. */
  heartbeatMs?: number;
  log?: (line: string) => void;
};

/**
 * The process's one LISTEN connection, outside Prisma's pool (a pooled connection would be
 * handed to queries and lose the LISTEN). Every feature that wakes on database changes shares
 * it: the gateway agent streams, the realtime events and the background jobs. Each replica
 * listens on its own, so every replica wakes. It reconnects with backoff; while it is down,
 * subscribers fall back to polling or catch up when it is back.
 *
 * The same session holds the background jobs' advisory locks (`JobLocks`): they need a session
 * that stays put, and they end with it, so a replica that dies or loses the connection frees
 * its jobs for the others.
 */
export class PgBus implements NotificationBus, JobLocks {
  private readonly url: string;
  private readonly channels: readonly string[];
  private readonly options: Required<BusOptions>;
  private readonly handlers = new Map<string, Set<ChannelHandler>>();
  private readonly statusHandlers = new Set<(listening: boolean) => void>();
  /** Advisory locks this session holds (cleared when the session ends: the server frees them). */
  private readonly held = new Set<string>();
  private client: pg.Client | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private backoffMs: number;
  private stopped = true;
  private up = false;
  private warned = false;
  constructor(url: string, channels: readonly string[], options: BusOptions = {}) {
    this.url = url;
    this.channels = channels;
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
  subscribe(channel: string, handler: ChannelHandler): () => void {
    if (!this.channels.includes(channel)) throw new Error(`Not listening on ${channel}`);
    const set = this.handlers.get(channel) ?? new Set();
    set.add(handler);
    this.handlers.set(channel, set);
    return () => set.delete(handler);
  }
  onConnectionChange(handler: (listening: boolean) => void): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }
  /**
   * The generation watchers' view of one channel: the payload names a topic, and a connection
   * change wakes every topic (a notification may have been missed).
   */
  changes(channel: string): ChangeSource {
    const isListening = () => this.listening;
    const onPayload = (handler: ChannelHandler) => this.subscribe(channel, handler);
    const onStatus = (handler: () => void) => this.onConnectionChange(handler);
    return {
      get listening() {
        return isListening();
      },
      subscribe(topic, wake) {
        const off = onPayload((payload) => {
          if (payload === topic) wake();
        });
        const offStatus = onStatus(() => wake());
        return () => {
          off();
          offStatus();
        };
      },
    };
  }
  async hold(key: string): Promise<boolean | null> {
    const client = this.client;
    if (!client || !this.up) return null;
    if (this.held.has(key)) return true;
    try {
      const { rows } = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked",
        [key],
      );
      // Taken on a session that has since ended: nothing is held.
      if (this.client !== client) return null;
      if (rows[0]?.locked) this.held.add(key);
      return rows[0]?.locked ?? null;
    } catch {
      return null;
    }
  }
  async release(key: string): Promise<void> {
    const client = this.client;
    if (!client || !this.held.delete(key)) return;
    await client
      .query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [key])
      .catch(() => undefined);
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
    const wasUp = this.up;
    await this.drop();
    if (wasUp) this.announce();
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
      if (this.channels.includes(message.channel))
        this.dispatch(message.channel, message.payload ?? "");
    });
    client.on("error", (error) => this.lost(client, error));
    client.on("end", () => this.lost(client, new Error("connection ended")));
    try {
      await client.connect();
      for (const channel of this.channels)
        await client.query(`LISTEN ${pg.escapeIdentifier(channel)}`);
    } catch (error) {
      this.lost(client, error);
      return;
    }
    if (this.client !== client || this.stopped) return;
    this.up = true;
    this.backoffMs = this.options.minBackoffMs;
    if (this.warned) this.options.log("Change listener is back; waiters wake on notifications.");
    this.warned = false;
    this.heartbeat = setInterval(() => {
      client.query("SELECT 1").catch((error: unknown) => this.lost(client, error));
    }, this.options.heartbeatMs);
    this.heartbeat.unref();
    this.announce();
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
    if (wasUp) this.announce();
  }
  private async drop() {
    const client = this.client;
    this.client = null;
    this.up = false;
    this.held.clear();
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
  private dispatch(channel: string, payload: string) {
    for (const handler of this.handlers.get(channel) ?? []) {
      try {
        handler(payload);
      } catch (error) {
        this.options.log(`A ${channel} subscriber failed: ${String(error)}`);
      }
    }
  }
  private announce() {
    for (const handler of this.statusHandlers) {
      try {
        handler(this.up);
      } catch (error) {
        this.options.log(`A connection subscriber failed: ${String(error)}`);
      }
    }
  }
}
