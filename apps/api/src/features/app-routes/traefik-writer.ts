import { readFile } from "node:fs/promises";
import { projectionHash, type RoutingProjection } from "./gateway-routing.ts";

/**
 * Writes Traefik's dynamic file only when the routing projection changes, so policy edits never
 * make Traefik reload. Changes within `coalesceMs` of the first one are written together, once,
 * with the newest projection (a trailing window that a stream of changes cannot postpone).
 */
export class TraefikWriter {
  private readonly path: string;
  private readonly render: (projection: RoutingProjection) => string;
  private readonly write: (path: string, contents: string) => Promise<void>;
  private readonly coalesceMs: number;
  /** The hash of what the file holds, once known. */
  private current: string | null = null;
  private pending: { projection: RoutingProjection; hash: string } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  /** Files actually written (renders that matched the file on disk are not counted). */
  writes = 0;
  lastError: string | null = null;

  constructor(options: {
    path: string;
    render: (projection: RoutingProjection) => string;
    write: (path: string, contents: string) => Promise<void>;
    coalesceMs?: number;
  }) {
    this.path = options.path;
    this.render = options.render;
    this.write = options.write;
    this.coalesceMs = options.coalesceMs ?? 250;
  }

  /** The hash written last, or null before the first write. */
  get written(): string | null {
    return this.current;
  }

  update(projection: RoutingProjection): void {
    const hash = projectionHash(projection);
    if (hash === (this.pending?.hash ?? this.current)) return;
    this.pending = { projection, hash };
    this.timer ??= setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.coalesceMs);
  }

  /** Writes what is pending now; resolves when nothing is being written. */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    while (this.running) await this.running;
    const next = this.pending;
    if (!next) return;
    this.pending = null;
    this.running = this.store(next).finally(() => {
      this.running = null;
    });
    await this.running;
  }

  private async store(next: { projection: RoutingProjection; hash: string }) {
    if (next.hash === this.current) return;
    const contents = this.render(next.projection);
    try {
      // After a restart the file usually holds this already: rewriting it would reload Traefik.
      if (
        this.current === null &&
        (await readFile(this.path, "utf8").catch(() => null)) === contents
      )
        this.current = next.hash;
      else {
        await this.write(this.path, contents);
        this.current = next.hash;
        this.writes++;
      }
      this.lastError = null;
    } catch {
      this.lastError = "traefik_file_write_failed";
      // Try again soon, unless something newer is already waiting.
      if (!this.pending) this.update(next.projection);
    }
  }
}
