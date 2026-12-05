import { useEffect, useState } from "react";
import { trackRequest } from "@/lib/slow-requests";
import { parseSample } from "./parse";
import { CONNECT_ORIGIN, getConnectToken, invalidateConnectToken } from "./token";
import type { MetricsSample } from "./types";

/**
 * `GET /machines/{id}/live` read with fetch (proposal finding 2): EventSource cannot send the
 * bearer header, and the token must never go in a URL or cookie. The stream is reopened with
 * `Last-Event-ID` before the 5-minute token runs out, backs off on errors, and reports a stall
 * (no event for 10 s) without dropping the last values.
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

/** `promise`, or a rejection as soon as `signal` aborts (the stall timer gives up on it). */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    promise.then(resolve, reject);
  });
}

export type LiveState = "connecting" | "live" | "stalled" | "offline";

const RENEW_MS = 270_000;
const STALL_MS = 10_000;
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000];

export function openLiveStream(
  machineId: string,
  handlers: { onSample: (sample: MetricsSample) => void; onState: (state: LiveState) => void },
): () => void {
  let closed = false;
  let lastId: string | undefined;
  let failures = 0;
  let current: AbortController | null = null;
  let stallTimer: number | undefined;

  const armStall = () => {
    window.clearTimeout(stallTimer);
    stallTimer = window.setTimeout(() => {
      handlers.onState("stalled");
      current?.abort();
    }, STALL_MS);
  };

  async function connect() {
    while (!closed) {
      const controller = new AbortController();
      current = controller;
      const renew = window.setTimeout(() => controller.abort(), RENEW_MS);
      let renewing = false;
      controller.signal.addEventListener("abort", () => (renewing = true), { once: true });
      // Armed before the token and the request: a connection that never answers is a stall
      // too, so it is retried instead of staying at 「正在連線…」 (2026-12-06).
      armStall();
      const url = `${CONNECT_ORIGIN}/api/v1/machines/${encodeURIComponent(machineId)}/live`;
      let opened: ((status: number | null) => void) | undefined;
      try {
        const token = await untilAborted(getConnectToken(), controller.signal);
        opened = trackRequest("stream", url);
        const response = await fetch(url, {
          credentials: "omit",
          cache: "no-store",
          signal: controller.signal,
          headers: {
            Accept: "text/event-stream",
            Authorization: `Bearer ${token.accessToken}`,
            ...(lastId ? { "Last-Event-ID": lastId } : {}),
          },
        });
        opened(response.status);
        if (response.status === 401) invalidateConnectToken();
        if (!response.ok || !response.body) throw new Error(`live ${response.status}`);
        armStall();
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        const parse = createSseParser();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const event of parse(value)) {
            if (event.id) lastId = event.id;
            armStall();
            if (event.event !== "message" && event.event !== "sample") continue;
            try {
              handlers.onSample(parseSample(JSON.parse(event.data)));
              failures = 0;
              handlers.onState("live");
            } catch {
              // One malformed event is skipped; the stream goes on.
            }
          }
        }
      } catch {
        opened?.(null);
        if (closed) break;
        if (!renewing) {
          handlers.onState(failures === 0 ? "connecting" : "offline");
          const wait = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)]!;
          failures++;
          await new Promise((resolve) => window.setTimeout(resolve, wait));
        }
      } finally {
        window.clearTimeout(renew);
        window.clearTimeout(stallTimer);
      }
    }
  }

  handlers.onState("connecting");
  void connect();
  return () => {
    closed = true;
    window.clearTimeout(stallTimer);
    current?.abort();
  };
}

/** A rolling 5-minute window of 2-second samples (150 slots). */
export const LIVE_SLOTS = 150;
export const LIVE_STEP_SECONDS = 2;

/**
 * Live samples while the page is visible: the stream is closed when the tab is hidden, which
 * stops the daemon's 2-second mode, and reopened when it is shown again.
 */
export function useLiveSamples(machineId: string, enabled: boolean) {
  const [samples, setSamples] = useState<MetricsSample[]>([]);
  const [state, setState] = useState<LiveState>("connecting");
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    if (!enabled || !visible) return;
    return openLiveStream(machineId, {
      onSample: (sample) => setSamples((previous) => [...previous, sample].slice(-LIVE_SLOTS)),
      onState: setState,
    });
  }, [machineId, enabled, visible]);
  return { samples, state };
}
