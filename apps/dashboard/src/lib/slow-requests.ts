import type { components } from "@/api/schema.gen";

/**
 * Slow-request diagnostics (2026-12-06): pages that sat on a skeleton for seconds although every
 * server hop measures fast. Any request the dashboard waits on for 4 s or more, or that is still
 * pending at 10 s, sends one report with the browser's own view of where the time went (Resource
 * Timing), so a stall between the browser and Portal can be told from a slow server. Reports
 * carry path templates and timings only: no IDs, query values, bodies or headers.
 */

export type SlowRequest = components["schemas"]["ClientSlowRequest"];
type Kind = SlowRequest["kind"];

export const SLOW_MS = 4_000;
export const PENDING_MS = 10_000;
/** Per tab: at most this many reports in a window, and one per path template in it. */
const TAB_LIMIT = 8;
const WINDOW_MS = 10 * 60_000;

const inflight = new Map<string, number>();
let sent: { at: number; key: string }[] = [];

const ID_LIKE = /^(?:[A-Za-z][A-Za-z0-9-]{0,39})$/;
const WORD = /^(?:[a-z][a-z-]*|v\d)$/;

/**
 * `/api/v1/machines/0b6…/live?x=1` → `/api/v1/machines/:id/live`. A segment is kept only when it
 * is a lowercase word (the API's own vocabulary) or a version (`v1`); anything with digits, dots, `@`, capitals or
 * escapes, or longer than 40 characters, becomes `:id`.
 */
export function pathTemplate(path: string): string {
  const bare = path.split(/[?#]/, 1)[0] ?? "/";
  const segments = bare
    .split("/")
    .filter(Boolean)
    .slice(0, 12)
    .map((segment) => (WORD.test(segment) && segment.length <= 40 ? segment : ":id"));
  return segments.length ? `/${segments.join("/")}` : "/";
}

const ms = (value: number) => Math.max(0, Math.min(600_000, Math.round(value)));

/** The phases of the newest Resource Timing entry for `url` that started at or after `since`. */
export function timingFor(url: string, since: number): SlowRequest["timing"] {
  if (typeof performance === "undefined" || !performance.getEntriesByName) return null;
  const entries = performance
    .getEntriesByName(url, "resource")
    .filter((entry): entry is PerformanceResourceTiming => entry.startTime >= since - 50);
  const entry = entries.at(-1);
  if (!entry) return null;
  // Cross-origin entries without Timing-Allow-Origin report 0 for every phase but the total.
  const sent = entry.requestStart || entry.fetchStart;
  return {
    queued: ms((entry.domainLookupStart || sent) - entry.startTime),
    dns: ms(entry.domainLookupEnd - entry.domainLookupStart),
    connect: ms(entry.connectEnd - entry.connectStart),
    tls: ms(entry.secureConnectionStart > 0 ? entry.connectEnd - entry.secureConnectionStart : 0),
    ttfb: ms(entry.responseStart - sent),
    download: ms(entry.responseEnd - entry.responseStart),
    protocol: (entry.nextHopProtocol || "").slice(0, 16),
    transferSize: Math.max(0, Math.round(entry.transferSize ?? 0)),
  };
}

function build(): string | null {
  const src = document.querySelector('script[type="module"][src]')?.getAttribute("src");
  const entry = src ? new URL(src, window.location.origin).pathname : null;
  return entry && /^\/assets\/index-[A-Za-z0-9_-]+\.js$/.test(entry) ? entry : null;
}

/** Sends one report unless this tab's budget is spent. Never tracked itself. */
export function sendReport(
  report: SlowRequest,
  now = Date.now(),
  post: (body: string) => void = defaultPost,
): boolean {
  sent = sent.filter((item) => now - item.at < WINDOW_MS);
  const key = `${report.kind} ${report.method} ${report.path}`;
  if (sent.length >= TAB_LIMIT || sent.some((item) => item.key === key)) return false;
  sent.push({ at: now, key });
  post(JSON.stringify(report));
  return true;
}

function defaultPost(body: string) {
  void fetch("/api/v1/me/client-diagnostics", {
    method: "POST",
    credentials: "same-origin",
    keepalive: true,
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body,
    signal: AbortSignal.timeout(15_000),
  })
    .then((response) => response.body?.cancel())
    .catch(() => undefined);
}

/** For tests: forget what this tab has sent. */
export function resetSlowRequests() {
  sent = [];
  inflight.clear();
}

/**
 * Call when a request starts; call the returned function with its status (or null) when it
 * settles. `url` may be relative; `label` replaces the path for things without one (chunks).
 */
export function trackRequest(
  kind: Kind,
  url: string,
  method = "GET",
  label?: string,
): (status: number | null) => void {
  // Diagnostics never break the request they watch: anything missing (tests, old browsers)
  // turns the tracker off.
  try {
    return track(kind, url, method, label);
  } catch {
    return () => {};
  }
}

function track(
  kind: Kind,
  url: string,
  method: string,
  label: string | undefined,
): (status: number | null) => void {
  const absolute = new URL(url, window.location.origin);
  const origin = absolute.origin;
  const started = performance.now();
  inflight.set(origin, (inflight.get(origin) ?? 0) + 1);
  let reported = false;
  const report = (status: number | null, pending: boolean) => {
    reported = true;
    try {
      send(status, pending);
    } catch {
      // A report that cannot be built is dropped.
    }
  };
  const send = (status: number | null, pending: boolean) =>
    sendReport({
      kind,
      method:
        (["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const).find(
          (value) => value === method.toUpperCase(),
        ) ?? "GET",
      path: label ? pathTemplate(`/${label}`) : pathTemplate(absolute.pathname),
      status: status !== null && status >= 100 && status <= 599 ? status : null,
      pending,
      durationMs: ms(performance.now() - started),
      timing: pending ? null : timingFor(absolute.href, started),
      serviceWorker: Boolean(navigator.serviceWorker?.controller),
      visibility: document.visibilityState === "hidden" ? "hidden" : "visible",
      online: navigator.onLine,
      inflight: Math.min(1000, inflight.get(origin) ?? 0),
      page: pathTemplate(window.location.pathname),
      build: build(),
    });
  const timer = window.setTimeout(() => report(null, true), PENDING_MS);
  let settled = false;
  return (status) => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    inflight.set(origin, Math.max(0, (inflight.get(origin) ?? 1) - 1));
    if (reported || performance.now() - started < SLOW_MS) return;
    // The Resource Timing entry lands when the body ends; read it on the next task.
    window.setTimeout(() => report(status, false), 0);
  };
}

/** A lazy chunk's loader, timed like a request (`/chunk/<name>`). */
export function timedImport<T>(name: string, load: () => Promise<T>): () => Promise<T> {
  return () => {
    const kebab = name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
    const done = trackRequest("chunk", "/assets/", "GET", `chunk/${kebab}`);
    return load().then(
      (module) => {
        done(200);
        return module;
      },
      (error: unknown) => {
        done(null);
        throw error;
      },
    );
  };
}

/** Same-origin `/assets/` files (nested chunks, CSS, fonts) that took 4 s or more. */
export function watchSlowAssets(): () => void {
  if (typeof PerformanceObserver === "undefined") return () => {};
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
      if (entry.duration < SLOW_MS) continue;
      const url = new URL(entry.name, window.location.origin);
      if (url.origin !== window.location.origin || !url.pathname.startsWith("/assets/")) continue;
      const file = url.pathname.slice("/assets/".length).replace(/-[A-Za-z0-9_]{6,}(?=\.)/, "");
      const name = file.replace(/\.[a-z0-9]+$/, "").replace(/[^A-Za-z0-9-]/g, "-") || "file";
      sendReport({
        kind: "asset",
        method: "GET",
        path: pathTemplate(`/asset/${ID_LIKE.test(name) ? name.toLowerCase() : "file"}`),
        status: entry.responseStatus || null,
        pending: false,
        durationMs: ms(entry.duration),
        timing: timingFor(entry.name, entry.startTime),
        serviceWorker: Boolean(navigator.serviceWorker?.controller),
        visibility: document.visibilityState === "hidden" ? "hidden" : "visible",
        online: navigator.onLine,
        inflight: Math.min(1000, inflight.get(window.location.origin) ?? 0),
        page: pathTemplate(window.location.pathname),
        build: build(),
      });
    }
  });
  observer.observe({ type: "resource", buffered: false });
  return () => observer.disconnect();
}
