import { useCallback, useEffect, useState } from "react";
import { trackRequest } from "@/lib/slow-requests";
import { getMetrics } from "./client";
import { parseSample } from "./parse";
import { CONNECT_ORIGIN, getConnectToken, invalidateConnectToken } from "./token";
import type { MetricsSample } from "./types";

/**
 * `GET /machines/{id}/live` read with fetch (proposal finding 2): EventSource cannot send the
 * bearer header, and the token must never go in a URL or cookie. The stream is reopened with
 * `Last-Event-ID` before the 5-minute token runs out, backs off on errors, and reports a stall
 * (no event for 10 s) without dropping the last values.
 *
 * Every state is reported, never swallowed (2026-12-06: a renamed field made every sample fail
 * to parse, and the page sat at 「正在連線…」 with no hint why).
 */

export type SseEvent = { id?: string; event: string; data: string };

/** A line-based text/event-stream parser (WHATWG HTML §9.2.6), fed in arbitrary chunks. */
export function createSseParser() {
  let buffer = "";
  let data: string[] = [];
  let event = "";
  let id: string | undefined;
  return function push(chunk: string): SseEvent[] {
    buffer += chunk;
    const out: SseEvent[] = [];
    let newline: number;
    while ((newline = buffer.search(/\r\n|\r|\n/)) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + (buffer.startsWith("\r\n", newline) ? 2 : 1));
      if (line === "") {
        if (data.length) out.push({ id, event: event || "message", data: data.join("\n") });
        data = [];
        event = "";
        continue;
      }
      if (line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "data") data.push(value);
      else if (field === "event") event = value;
      else if (field === "id" && !value.includes("\0")) id = value;
    }
    return out;
  };
}

/** Why the live stream stopped for good, or keeps failing. */
export type LiveFailure =
  /** 401 twice, 403 or 404: this person may not watch this machine (or it is gone). */
  | "forbidden"
  /** 429: this account opened the stream too often (Connect allows 10 a minute); tried again later. */
  | "busy"
  /** 503: the relay cannot reach the machine; tried again later. */
  | "offline"
  /** Samples arrived but this page cannot read them: the page needs updating. */
  | "unreadable";

/**
 * - `connecting`: opening the stream (token, request).
 * - `waiting`: the stream is open; the machine's first sample has not arrived yet (watching
 *   switches the daemon to 2-second samples).
 * - `live`: samples are arriving.
 * - `stalled`: reconnecting at `retryAt`. `quiet`: the stream was open but the machine sent
 *   nothing for 10 s; `broken`: the connection failed or ended.
 * - `failed`: see `reason`; `retryAt` when it is tried again by itself, else null.
 */
export type LiveStatus =
  | { kind: "connecting" }
  | { kind: "waiting" }
  | { kind: "live" }
  | { kind: "stalled"; cause: "quiet" | "broken"; retryAt: number | null }
  | { kind: "failed"; reason: LiveFailure; retryAt: number | null };

export const RENEW_MS = 270_000;
export const STALL_MS = 10_000;
export const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];
/** A 429 without Retry-After waits this long. */
const BUSY_MS = 30_000;
/** Unreadable samples in a row, after a good one, before the stream is called unreadable. */
const UNREADABLE_RUN = 3;

/** What the stream needs from the outside world; tests pass fakes. */
export type LiveDeps = {
  fetch: typeof fetch;
  token: () => Promise<{ accessToken: string }>;
  invalidateToken: () => void;
  setTimeout: (run: () => void, ms: number) => unknown;
  clearTimeout: (timer: unknown) => void;
  now: () => number;
  /** Diagnostics for a sample the page could not read (the console by default). */
  report: (message: string, detail: unknown) => void;
};

const defaultDeps: LiveDeps = {
  fetch: (...args) => fetch(...args),
  token: getConnectToken,
  invalidateToken: invalidateConnectToken,
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (timer) => globalThis.clearTimeout(timer as number),
  now: Date.now,
  report: (message, detail) => console.error(message, detail),
};

class HttpFailure extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number | null,
  ) {
    super(`live ${status}`);
  }
}

class Unreadable extends Error {}

/** `Retry-After` in seconds or as a date, in milliseconds from `now`. */
export function retryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** `promise`, or a rejection as soon as `signal` aborts (the stall timer gives up on it). */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    promise.then(resolve, reject);
  });
}

export function openLiveStream(
  machineId: string,
  handlers: { onSample: (sample: MetricsSample) => void; onStatus: (status: LiveStatus) => void },
  deps: LiveDeps = defaultDeps,
): () => void {
  return openConnectStream(
    "/machines/" + encodeURIComponent(machineId) + "/live",
    "sample",
    parseSample,
    handlers,
    deps,
  );
}

export function openConnectStream<T>(
  path: string,
  eventName: string,
  parseValue: (input: unknown) => T,
  handlers: { onSample: (sample: T) => void; onStatus: (status: LiveStatus) => void },
  deps: LiveDeps = defaultDeps,
): () => void {
  let closed = false;
  let lastId: string | undefined;
  /** Failed attempts in a row (backoff); reset by a good sample. */
  let failures = 0;
  let unauthorized = 0;
  let current: AbortController | null = null;
  let stallTimer: unknown;
  let wake: (() => void) | null = null;
  let status: LiveStatus | null = null;

  const report = (next: LiveStatus) => {
    if (closed) return;
    if (status && JSON.stringify(status) === JSON.stringify(next)) return;
    status = next;
    handlers.onStatus(next);
  };
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = deps.setTimeout(() => {
        wake = null;
        resolve();
      }, ms);
      wake = () => {
        deps.clearTimeout(timer);
        wake = null;
        resolve();
      };
    });

  async function connect() {
    while (!closed) {
      const controller = new AbortController();
      current = controller;
      let renewing = false;
      let stalled = false;
      let gotSample = false;
      let connected = false;
      let badRun = 0;
      const renew = deps.setTimeout(() => {
        renewing = true;
        controller.abort();
      }, RENEW_MS);
      // Armed before the token and the request: a connection that never answers is a stall
      // too, so it is retried instead of staying at 「正在連線…」.
      const armStall = () => {
        deps.clearTimeout(stallTimer);
        stallTimer = deps.setTimeout(() => {
          stalled = true;
          controller.abort();
        }, STALL_MS);
      };
      armStall();
      if (status?.kind !== "stalled" && status?.kind !== "failed") report({ kind: "connecting" });
      const url = `${CONNECT_ORIGIN}/api/v1${path}`;
      let opened: ((code: number | null) => void) | undefined;
      try {
        const token = await untilAborted(deps.token(), controller.signal);
        opened = trackRequest("stream", url);
        const response = await untilAborted(
          deps.fetch(url, {
            credentials: "omit",
            cache: "no-store",
            signal: controller.signal,
            headers: {
              Accept: "text/event-stream",
              Authorization: `Bearer ${token.accessToken}`,
              ...(lastId ? { "Last-Event-ID": lastId } : {}),
            },
          }),
          controller.signal,
        );
        opened(response.status);
        opened = undefined;
        if (!response.ok || !response.body)
          throw new HttpFailure(
            response.status,
            retryAfterMs(response.headers.get("Retry-After"), deps.now()),
          );
        unauthorized = 0;
        connected = true;
        armStall();
        // Connected; the machine's first sample is on its way (it may already be in the buffer).
        // After a quiet stall it stays quiet until a sample arrives, without a countdown.
        if (status?.kind === "stalled" && status.cause === "quiet")
          report({ kind: "stalled", cause: "quiet", retryAt: null });
        else if (status?.kind !== "live") report({ kind: "waiting" });
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        controller.signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), {
          once: true,
        });
        const parse = createSseParser();
        for (;;) {
          const { value, done } = await untilAborted(reader.read(), controller.signal);
          if (done) break;
          for (const event of parse(value)) {
            if (event.id) lastId = event.id;
            armStall();
            if (event.event !== "message" && event.event !== eventName) continue;
            let sample: T;
            try {
              sample = parseValue(JSON.parse(event.data));
            } catch (error) {
              deps.report("HsuLab Connect: a live sample could not be read", {
                path,
                error,
                ...(eventName === "sample" ? { data: event.data.slice(0, 500) } : {}),
              });
              badRun++;
              // Before any good sample, one is enough: reconnecting would read the same data.
              if (!gotSample || badRun >= UNREADABLE_RUN) throw new Unreadable();
              continue;
            }
            badRun = 0;
            gotSample = true;
            failures = 0;
            handlers.onSample(sample);
            report({ kind: "live" });
          }
        }
        // The server ended the stream: reconnect like any other break.
        throw new Error("ended");
      } catch (error) {
        opened?.(null);
        if (closed) break;
        if (error instanceof Unreadable) {
          controller.abort();
          report({ kind: "failed", reason: "unreadable", retryAt: null });
          await new Promise<void>((resolve) => (wake = resolve));
          wake = null;
          failures = 0;
          continue;
        }
        if (renewing && !stalled) continue;
        if (error instanceof HttpFailure) {
          if (error.status === 401) {
            deps.invalidateToken();
            unauthorized++;
          }
          if (error.status === 403 || error.status === 404 || unauthorized >= 2) {
            report({ kind: "failed", reason: "forbidden", retryAt: null });
            await new Promise<void>((resolve) => (wake = resolve));
            wake = null;
            failures = 0;
            unauthorized = 0;
            continue;
          }
          if (error.status === 429 || error.status === 503) {
            const wait =
              error.retryAfterMs ??
              (error.status === 429
                ? BUSY_MS
                : BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!);
            failures++;
            report({
              kind: "failed",
              reason: error.status === 429 ? "busy" : "offline",
              retryAt: deps.now() + wait,
            });
            await sleep(wait);
            continue;
          }
        }
        // A stall, a broken connection or a server error: keep the last values, try again.
        const wait = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!;
        failures++;
        report({
          kind: "stalled",
          cause: stalled && connected ? "quiet" : "broken",
          retryAt: deps.now() + wait,
        });
        await sleep(wait);
      } finally {
        deps.clearTimeout(renew);
        deps.clearTimeout(stallTimer);
      }
    }
  }

  void connect();
  return () => {
    closed = true;
    deps.clearTimeout(stallTimer);
    current?.abort();
    wake?.();
  };
}

/** Tries again now: after a failure that waits for the person, or to skip a backoff. */
export type LiveRetry = () => void;

/** A rolling 5-minute window of 2-second samples (150 slots). */
export const LIVE_SLOTS = 150;
export const LIVE_STEP_SECONDS = 2;
/** What the live hook keeps: the window, and one sample before it so the line enters from the
 * left edge. */
const KEEP_MS = (LIVE_SLOTS * LIVE_STEP_SECONDS + 60) * 1000;

/**
 * `incoming` added to `kept`, in time order, without a sample twice (the stream opens with the
 * latest stored sample, which the history has too), and none older than the window.
 */
export function mergeSamples(
  kept: readonly MetricsSample[],
  incoming: readonly MetricsSample[],
  now: number,
): MetricsSample[] {
  const byTime = new Map<number, MetricsSample>();
  for (const sample of [...kept, ...incoming]) {
    const at = Date.parse(sample.t);
    if (Number.isNaN(at) || at < now - KEEP_MS) continue;
    byTime.set(at, sample);
  }
  return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([, sample]) => sample);
}

/**
 * Live samples while the page is visible: the stream is closed when the tab is hidden, which
 * stops the daemon's 2-second mode, and reopened when it is shown again. The last values stay
 * on a stall or a failure.
 *
 * The window never starts empty: each time the stream opens, the relay's stored samples of the
 * last minutes (60 s apart, 2026-12-07) fill what the page did not see, and the chart joins them
 * to the 2-second ones.
 */
export function useLiveSamples(machineId: string, enabled: boolean) {
  const [samples, setSamples] = useState<MetricsSample[]>([]);
  const [status, setStatus] = useState<LiveStatus>({ kind: "connecting" });
  const [attempt, setAttempt] = useState(0);
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    if (!enabled || !visible) return;
    const history = new AbortController();
    // A failed history read only means the line starts with the stream, as before.
    getMetrics(machineId, "1h", history.signal).then(
      (stored) => setSamples((previous) => mergeSamples(previous, stored, Date.now())),
      () => {},
    );
    const close = openLiveStream(machineId, {
      onSample: (sample) => setSamples((previous) => mergeSamples(previous, [sample], Date.now())),
      onStatus: setStatus,
    });
    return () => {
      history.abort();
      close();
    };
  }, [machineId, enabled, visible, attempt]);
  const retry: LiveRetry = useCallback(() => {
    setStatus({ kind: "connecting" });
    setAttempt((value) => value + 1);
  }, []);
  return { samples, status, retry };
}
