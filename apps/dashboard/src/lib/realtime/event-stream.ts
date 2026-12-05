import { eventKinds, type EventDataByKind, type EventHandler, type EventKind } from "./kinds";

/** The parts of `EventSource` the stream uses, so tests can pass a fake. */
export type SourceLike = {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
};

/** The page's visibility, injectable for tests. */
export type Visibility = { hidden(): boolean; onChange(listener: () => void): () => void };

export type EventStreamOptions = {
  url?: string;
  createSource?: (url: string) => SourceLike;
  visibility?: Visibility;
  /** How long a hidden tab keeps the stream. */
  hiddenCloseMs?: number;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  random?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

const CLOSED = 2;

const browserVisibility: Visibility = {
  hidden: () => typeof document !== "undefined" && document.visibilityState === "hidden",
  onChange(listener) {
    if (typeof document === "undefined") return () => undefined;
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};

/**
 * The tab's one connection to `/api/v1/events` (docs/REALTIME.md). Open only while the page is
 * visible (closed after 30 s hidden), reconnecting with backoff and resuming after the last
 * event seen. Features subscribe to kinds; they never open their own stream.
 */
export class EventStream {
  private readonly options: Required<EventStreamOptions>;
  private readonly handlers = new Map<EventKind, Set<EventHandler<EventKind>>>();
  private readonly statusListeners = new Set<(connected: boolean) => void>();
  private source: SourceLike | null = null;
  private retryTimer: unknown = null;
  private hiddenTimer: unknown = null;
  private offVisibility: (() => void) | null = null;
  private backoffMs: number;
  private lastId = "";
  private running = false;
  private isConnected = false;
  /** Opened at least once: a later open is a reconnect (something may have been missed). */
  private everOpened = false;
  /** The current connection follows an earlier one. */
  private reopened = false;
  constructor(options: EventStreamOptions = {}) {
    this.options = {
      url: "/api/v1/events",
      createSource: (url) => new EventSource(url, { withCredentials: true }),
      visibility: browserVisibility,
      hiddenCloseMs: 30_000,
      minBackoffMs: 1_000,
      maxBackoffMs: 30_000,
      random: Math.random,
      setTimer: (run, ms) => setTimeout(run, ms),
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      ...options,
    };
    this.backoffMs = this.options.minBackoffMs;
  }

  get connected(): boolean {
    return this.isConnected;
  }

  /** Calls `handler` for every event of `kind`; returns the unsubscribe function. */
  subscribe<K extends EventKind>(kind: K, handler: EventHandler<K>): () => void {
    const set = this.handlers.get(kind) ?? new Set();
    set.add(handler as EventHandler<EventKind>);
    this.handlers.set(kind, set);
    return () => set.delete(handler as EventHandler<EventKind>);
  }

  /**
   * Whether the stream is up; `reconnected` is true when it opened again after a gap (pages
   * then refetch what they show, since an event may have been missed).
   */
  onStatus(listener: (connected: boolean, reconnected: boolean) => void): () => void {
    const wrapped = (connected: boolean) => listener(connected, connected && this.reopened);
    this.statusListeners.add(wrapped);
    return () => this.statusListeners.delete(wrapped);
  }

  /** Starts following visibility (signed in). */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.offVisibility = this.options.visibility.onChange(() => this.visibilityChanged());
    if (!this.options.visibility.hidden()) this.open();
  }

  /** Closes everything (signed out). */
  stop(): void {
    this.running = false;
    this.offVisibility?.();
    this.offVisibility = null;
    this.clear("retryTimer");
    this.clear("hiddenTimer");
    this.close();
    this.everOpened = false;
    this.lastId = "";
  }

  private visibilityChanged() {
    if (!this.running) return;
    if (this.options.visibility.hidden()) {
      if (this.hiddenTimer === null)
        this.hiddenTimer = this.options.setTimer(() => {
          this.hiddenTimer = null;
          this.clear("retryTimer");
          this.close();
        }, this.options.hiddenCloseMs);
      return;
    }
    this.clear("hiddenTimer");
    if (!this.source && this.retryTimer === null) this.open();
  }

  private open() {
    if (!this.running || this.source) return;
    const url = this.lastId
      ? `${this.options.url}?lastEventId=${encodeURIComponent(this.lastId)}`
      : this.options.url;
    const source = this.options.createSource(url);
    this.source = source;
    source.onopen = () => {
      if (this.source !== source) return;
      this.backoffMs = this.options.minBackoffMs;
      this.reopened = this.everOpened;
      this.everOpened = true;
      this.setConnected(true);
    };
    source.onerror = () => {
      if (this.source !== source) return;
      this.setConnected(false);
      // The browser retries by itself unless the response was an error (401, 503…): then
      // back off and open again ourselves.
      if (source.readyState === CLOSED) {
        this.close();
        this.scheduleRetry();
      }
    };
    for (const kind of eventKinds)
      source.addEventListener(kind, (event) => this.dispatch(kind, event));
    // The server's `replaced` (another tab took this slot): do not fight it while visible.
    source.addEventListener("replaced", () => {
      this.close();
      this.scheduleRetry(this.options.maxBackoffMs);
    });
  }

  private dispatch(kind: EventKind, event: MessageEvent<string>) {
    if (event.lastEventId) this.lastId = event.lastEventId;
    let data: unknown = {};
    try {
      data = event.data ? JSON.parse(event.data) : {};
    } catch {
      return;
    }
    for (const handler of this.handlers.get(kind) ?? []) {
      try {
        handler(data as EventDataByKind[EventKind], { id: event.lastEventId ?? "" });
      } catch (error) {
        console.error(`realtime ${kind} handler failed`, error);
      }
    }
  }

  private scheduleRetry(minimum = 0) {
    if (!this.running || this.retryTimer !== null) return;
    const base = Math.max(this.backoffMs, minimum);
    const delay = base * (0.75 + this.options.random() * 0.5);
    this.backoffMs = Math.min(this.backoffMs * 2, this.options.maxBackoffMs);
    this.retryTimer = this.options.setTimer(() => {
      this.retryTimer = null;
      if (!this.options.visibility.hidden()) this.open();
    }, delay);
  }

  private close() {
    const source = this.source;
    this.source = null;
    if (source) {
      source.onopen = null;
      source.onerror = null;
      source.close();
    }
    this.setConnected(false);
  }

  private setConnected(connected: boolean) {
    if (this.isConnected === connected) return;
    this.isConnected = connected;
    for (const listener of this.statusListeners) listener(connected);
  }

  private clear(name: "retryTimer" | "hiddenTimer") {
    if (this[name] !== null) this.options.clearTimer(this[name]);
    this[name] = null;
  }
}

/** The tab's stream. */
export const eventStream = new EventStream();
