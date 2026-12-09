import type { Db } from "../db.ts";
import { effectiveRoles } from "../security.ts";
import type { NotificationBus } from "./bus.ts";
import { EVENTS_CHANNEL, visibleTo, type StoredEvent } from "./events.ts";

/** One frame on the wire; `comment` frames keep idle connections open. */
export type Frame =
  | { id: string; event: string; data: string }
  | { event: "resync" | "replaced"; data: string }
  | { comment: string };

/** Where a connection's frames go (the SSE response); `close` ends it from the server side. */
export interface EventSink {
  send(frame: Frame): void;
  close(): void;
}

export type Viewer = { userId: string; sessionId: string; roles: readonly string[] };

type Connection = {
  viewer: Viewer;
  sink: EventSink;
  /** The newest event id this connection has been given (or skipped as not for it). */
  lastId: bigint;
  /** Ids sent by the resume replay, so the live drain does not send them twice. */
  replayed: Set<bigint>;
  openedAt: number;
};

export type HubOptions = {
  /** How far back `Last-Event-ID` can resume; older gaps get a `resync`. */
  replayWindowMs?: number;
  replayRows?: number;
  /** Streams per person on this replica; the oldest gives way. */
  maxPerUser?: number;
  heartbeatMs?: number;
  presenceMs?: number;
  /** How often sessions and roles of open streams are checked again. */
  revalidateMs?: number;
  now?: () => number;
};

const DEFAULTS: Required<Omit<HubOptions, "now">> = {
  replayWindowMs: 10 * 60_000,
  replayRows: 500,
  maxPerUser: 10,
  // Cloudflare closes a response idle for 100 s; well within that.
  heartbeatMs: 25_000,
  presenceMs: 60_000,
  revalidateMs: 5 * 60_000,
};

/** How far back each read looks for rows whose transaction committed late. */
const LOOKBACK_MS = 30_000;
/** Rows per page of a read. */
const DRAIN_PAGE = 500;

/** Reads that ran, for tests and metrics. */
export type HubStats = { drains: number; delivered: number };

/**
 * This replica's side of the realtime channel. On every notification (and whenever the listener
 * reconnects) it reads the events after the last one it saw, in one query however many streams
 * are open, and hands each to the streams whose viewer may see it. Ids come from one sequence, so
 * a stream that reconnects to another replica resumes from the same place.
 */
export class EventHub {
  private readonly db: Db;
  private readonly bus: NotificationBus;
  private readonly options: Required<HubOptions>;
  private readonly connections = new Set<Connection>();
  private readonly timers: ReturnType<typeof setInterval>[] = [];
  private readonly offs: (() => void)[] = [];
  private lastId: bigint | null = null;
  /** Ids delivered within the lookback (see drainOnce), with when they were. */
  private readonly seen = new Map<bigint, number>();
  private draining: Promise<void> | null = null;
  private again = false;
  readonly stats: HubStats = { drains: 0, delivered: 0 };
  constructor(db: Db, bus: NotificationBus, options: HubOptions = {}) {
    this.db = db;
    this.bus = bus;
    this.options = { ...DEFAULTS, now: Date.now, ...options };
  }
  get size(): number {
    return this.connections.size;
  }
  /** Streams open on this replica for one person. */
  openFor(userId: string): number {
    let count = 0;
    for (const connection of this.connections) if (connection.viewer.userId === userId) count++;
    return count;
  }
  start(): void {
    this.offs.push(
      this.bus.subscribe(EVENTS_CHANNEL, () => void this.drain()),
      // Back from a lost connection: catch up on what was notified meanwhile.
      this.bus.onConnectionChange((up) => {
        if (up) void this.drain();
      }),
    );
    const every = (ms: number, run: () => Promise<void> | void) => {
      const timer = setInterval(() => {
        if (this.connections.size) void Promise.resolve(run()).catch(() => undefined);
      }, ms);
      timer.unref();
      this.timers.push(timer);
    };
    every(this.options.heartbeatMs, () => this.heartbeat());
    every(this.options.presenceMs, () => this.touchPresence());
    every(this.options.revalidateMs, () => this.revalidate());
  }
  async stop(): Promise<void> {
    for (const off of this.offs.splice(0)) off();
    for (const timer of this.timers.splice(0)) clearInterval(timer);
    for (const connection of this.connections) this.drop(connection, true);
    await this.draining;
  }

  /**
   * Opens a stream for a viewer, resuming after `lastEventId` when it is within the replay
   * window (otherwise one `resync`). Returns the function that ends it (on disconnect).
   */
  async connect(viewer: Viewer, sink: EventSink, lastEventId?: bigint | null): Promise<() => void> {
    const head = await this.head();
    const connection: Connection = {
      viewer,
      sink,
      lastId: head,
      replayed: new Set(),
      openedAt: this.options.now(),
    };
    if (lastEventId !== undefined && lastEventId !== null && lastEventId < head)
      await this.replay(connection, lastEventId, head);
    this.connections.add(connection);
    this.enforceCap(viewer.userId);
    // Registered: from here on this stream receives every event (and counts toward the cap). Clients
    // and tests wait for this instead of guessing how long subscribing takes.
    this.safeSend(connection, { comment: "ready" });
    await this.db.session
      .updateMany({
        where: { id: viewer.sessionId },
        data: { streamSeenAt: new Date(this.options.now()) },
      })
      .catch(() => undefined);
    // Anything that arrived while this was connecting.
    void this.drain();
    return () => this.drop(connection, false);
  }

  /** The newest event id this replica has delivered (read once, then followed). */
  private async head(): Promise<bigint> {
    if (this.lastId !== null) return this.lastId;
    const now = this.options.now();
    const [newest, recent] = await Promise.all([
      this.db.realtimeEvent.findFirst({ orderBy: { id: "desc" }, select: { id: true } }),
      // Already in the past for this replica: the lookback must not deliver them as new.
      this.db.realtimeEvent.findMany({
        where: { createdAt: { gt: new Date(now - LOOKBACK_MS) } },
        select: { id: true },
      }),
    ]);
    for (const row of recent) this.seen.set(row.id, now);
    // Another call may have set it meanwhile; keep the larger (never go back).
    const id = newest?.id ?? 0n;
    if (this.lastId === null || this.lastId < id) this.lastId = id;
    return this.lastId;
  }

  private async replay(connection: Connection, after: bigint, upTo: bigint) {
    const { replayRows, replayWindowMs } = this.options;
    const [rows, oldest] = await Promise.all([
      this.db.realtimeEvent.findMany({
        where: { id: { gt: after, lte: upTo } },
        orderBy: { id: "asc" },
        take: replayRows + 1,
      }),
      this.db.realtimeEvent.findFirst({ orderBy: { id: "asc" }, select: { id: true } }),
    ]);
    const windowStart = this.options.now() - replayWindowMs;
    const pruned = !oldest || oldest.id > after + 1n;
    const tooMany = rows.length > replayRows;
    const tooOld = rows.some((row) => row.createdAt.getTime() < windowStart);
    if (pruned || tooMany || tooOld) {
      connection.sink.send({ event: "resync", data: "{}" });
      return;
    }
    for (const row of rows) {
      this.offer(connection, row);
      connection.replayed.add(row.id);
    }
  }

  /** Reads events after the last one seen and delivers them; one read at a time. */
  drain(): Promise<void> {
    if (this.draining) {
      this.again = true;
      return this.draining;
    }
    this.draining = (async () => {
      try {
        do {
          this.again = false;
          await this.drainOnce();
        } while (this.again);
      } finally {
        this.draining = null;
      }
    })();
    return this.draining;
  }

  /**
   * Ids come from a sequence, and transactions commit in any order: a smaller id can become visible
   * after a larger one was delivered. So after the cursor reads the newer rows, one bounded look-back
   * page covers the last `LOOKBACK_MS` and delivers only ids not yet seen. The cursor read pages until it
   * is exhausted and stops if a page does not move the cursor; the look-back never moves the cursor, so
   * a burst of rows cannot keep the read going (2026-12-09 regression).
   */
  private async drainOnce() {
    await this.head();
    this.stats.drains++;
    const now = this.options.now();
    for (const [id, at] of this.seen) if (at < now - 2 * LOOKBACK_MS) this.seen.delete(id);
    for (;;) {
      const rows = await this.db.realtimeEvent.findMany({
        where: { id: { gt: this.lastId! } },
        orderBy: { id: "asc" },
        take: DRAIN_PAGE,
      });
      if (rows.length === 0) break;
      await this.deliver(rows, now);
      const newest = rows.at(-1)!.id;
      // A page that does not move the cursor ends the read rather than repeating itself.
      if (newest <= this.lastId!) break;
      this.lastId = newest;
      if (rows.length < DRAIN_PAGE) break;
    }
    const late = await this.db.realtimeEvent.findMany({
      where: { id: { lte: this.lastId! }, createdAt: { gt: new Date(now - LOOKBACK_MS) } },
      orderBy: { id: "asc" },
      take: DRAIN_PAGE,
    });
    await this.deliver(late, now);
  }

  /** Hands rows not yet delivered to the streams whose viewers may see them. */
  private async deliver(rows: StoredEvent[], now: number) {
    const fresh = rows.filter((row) => !this.seen.has(row.id));
    if (!fresh.length) return;
    // Role audiences are checked against roles as they are now.
    if (fresh.some((row) => row.roles.length)) await this.refreshRoles();
    for (const row of fresh) {
      this.seen.set(row.id, now);
      for (const connection of this.connections) this.offer(connection, row);
    }
  }

  private offer(connection: Connection, row: StoredEvent) {
    // Replayed already (a stream that resumed while this row was being read).
    if (connection.replayed.has(row.id)) return;
    if (row.id > connection.lastId) connection.lastId = row.id;
    if (!visibleTo(row, connection.viewer)) return;
    this.stats.delivered++;
    this.safeSend(connection, {
      id: row.id.toString(),
      event: row.kind,
      data: JSON.stringify(row.data ?? {}),
    });
  }

  private safeSend(connection: Connection, frame: Frame) {
    try {
      connection.sink.send(frame);
    } catch {
      this.drop(connection, true);
    }
  }

  private enforceCap(userId: string) {
    const mine = [...this.connections]
      .filter((connection) => connection.viewer.userId === userId)
      .sort((a, b) => a.openedAt - b.openedAt);
    for (const connection of mine.slice(0, Math.max(0, mine.length - this.options.maxPerUser))) {
      this.safeSend(connection, { event: "replaced", data: "{}" });
      this.drop(connection, true);
    }
  }

  private drop(connection: Connection, close: boolean) {
    if (!this.connections.delete(connection)) return;
    if (close)
      try {
        connection.sink.close();
      } catch {
        // Already gone.
      }
  }

  heartbeat(): void {
    for (const connection of this.connections) this.safeSend(connection, { comment: "ping" });
  }

  /** One UPDATE for every open stream on this replica. */
  async touchPresence(): Promise<void> {
    const ids = [...new Set([...this.connections].map((c) => c.viewer.sessionId))];
    if (!ids.length) return;
    await this.db.session.updateMany({
      where: { id: { in: ids } },
      data: { streamSeenAt: new Date(this.options.now()) },
    });
  }

  /** Ends streams whose sign-in ended; refreshes roles. One query for all of them. */
  async revalidate(): Promise<void> {
    const ids = [...new Set([...this.connections].map((c) => c.viewer.sessionId))];
    if (!ids.length) return;
    const now = new Date(this.options.now());
    const live = await this.db.session.findMany({
      where: {
        id: { in: ids },
        revokedAt: null,
        recoveryOnly: false,
        expiresAt: { gt: now },
        user: { status: "ACTIVE" },
      },
      select: {
        id: true,
        user: {
          select: {
            id: true,
            kind: true,
            status: true,
            roles: { select: { role: { select: { key: true } } } },
          },
        },
      },
    });
    const roles = new Map(
      live.map((row) => [
        row.id,
        effectiveRoles(
          row.user,
          row.user.roles.map((r) => r.role.key),
        ),
      ]),
    );
    for (const connection of this.connections) {
      const current = roles.get(connection.viewer.sessionId);
      if (!current) this.drop(connection, true);
      else connection.viewer = { ...connection.viewer, roles: current };
    }
  }

  private async refreshRoles() {
    const userIds = [...new Set([...this.connections].map((c) => c.viewer.userId))];
    if (!userIds.length) return;
    const people = await this.db.user.findMany({
      where: { id: { in: userIds } },
      select: {
        id: true,
        kind: true,
        status: true,
        roles: { select: { role: { select: { key: true } } } },
      },
    });
    // Effective roles: the administrator rule decides `admin` (lib/administrators.ts).
    const byUser = new Map(
      people.map((person) => [
        person.id,
        effectiveRoles(
          person,
          person.roles.map((row) => row.role.key),
        ),
      ]),
    );
    for (const connection of this.connections)
      connection.viewer = {
        ...connection.viewer,
        roles: byUser.get(connection.viewer.userId) ?? [],
      };
  }
}
