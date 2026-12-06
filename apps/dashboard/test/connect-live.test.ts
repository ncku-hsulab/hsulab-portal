import { describe, expect, test } from "bun:test";
import {
  BACKOFF_MS,
  openLiveStream,
  retryAfterMs,
  STALL_MS,
  type LiveDeps,
  type LiveStatus,
} from "../src/features/connect/api/live";
import { parseSample } from "../src/features/connect/api/parse";
import type { MetricsSample } from "../src/features/connect/api/types";
import { liveLine } from "../src/features/connect/machines/usage";

const good = { t: "2026-12-06T10:00:00Z", cpuPercent: 12, memoryUsedBytes: 1024 };

describe("parseSample", () => {
  test("reads a contract sample", () => {
    expect(parseSample(good)).toMatchObject({ t: good.t, cpuPercent: 12 });
  });
  test("refuses the relay's old shape (`at` instead of `t`)", () => {
    const { t, ...rest } = good;
    expect(() => parseSample({ at: t, ...rest })).toThrow();
  });
  test("refuses a missing or non-numeric field", () => {
    expect(() => parseSample({ ...good, cpuPercent: "12" })).toThrow();
    expect(() => parseSample({ t: good.t, cpuPercent: 1 })).toThrow();
    expect(() => parseSample(null)).toThrow();
  });
  test("ignores a malformed optional field", () => {
    expect(parseSample({ ...good, gpus: "x" }).gpus).toBeUndefined();
  });
  test("reads the v0.4.1 readings; unknown ones stay absent, never 0", () => {
    const sample = parseSample({
      ...good,
      load1: 1.5,
      load5: 0,
      swapUsedBytes: 0,
      swapTotalBytes: 0,
      memoryCacheBytes: 3,
      interfaces: [{ name: "eth0", rxBytesPerSec: 10, txBytesPerSec: 2 }],
      gpus: [{ memoryUsedBytes: 1, smClockMhz: 1785 }],
    });
    expect(sample).toMatchObject({ load1: 1.5, load5: 0, swapTotalBytes: 0, memoryCacheBytes: 3 });
    expect(sample.load15).toBeUndefined();
    expect(sample.interfaces).toEqual([{ name: "eth0", rxBytesPerSec: 10, txBytesPerSec: 2 }]);
    expect(sample.gpus?.[0]).toMatchObject({ smClockMhz: 1785 });
    expect(sample.gpus?.[0]?.temperatureCelsius).toBeUndefined();
    expect(parseSample(good).interfaces).toBeUndefined();
  });
  test("a malformed v0.4.1 reading is dropped, the sample kept", () => {
    const sample = parseSample({ ...good, load1: "high", interfaces: [{ name: 1 }] });
    expect(sample.cpuPercent).toBe(12);
    expect(sample.load1).toBeUndefined();
    expect(sample.interfaces).toBeUndefined();
  });
});

/** A fake world: timers run when the test says, responses come from a queue. */
function world(responses: (() => Response | Promise<Response>)[]) {
  let clock = 1_000_000;
  let nextId = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const requests: RequestInit[] = [];
  const reports: unknown[] = [];
  let invalidated = 0;
  const deps: LiveDeps = {
    fetch: async (_url, init) => {
      requests.push(init ?? {});
      const next = responses.shift();
      if (!next) return new Promise<Response>(() => {});
      return next();
    },
    token: async () => ({ accessToken: "token" }),
    invalidateToken: () => invalidated++,
    setTimeout: (run, ms) => {
      const id = ++nextId;
      timers.set(id, { at: clock + ms, run });
      return id;
    },
    clearTimeout: (id) => timers.delete(id as number),
    now: () => clock,
    report: (_message, detail) => reports.push(detail),
  };
  return {
    deps,
    requests,
    reports,
    invalidated: () => invalidated,
    /** Moves the clock and runs every timer that falls due. */
    async advance(ms: number) {
      const until = clock + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        clock = due[1].at;
        due[1].run();
        await settle();
      }
      clock = until;
      await settle();
    },
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

/** A 200 event stream the test writes to. */
function stream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
  const encoder = new TextEncoder();
  return {
    response: () =>
      new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    send: (data: unknown, id?: number) =>
      controller.enqueue(
        encoder.encode(
          `${id ? `id: ${id}\n` : ""}event: sample\ndata: ${JSON.stringify(data)}\n\n`,
        ),
      ),
    end: () => controller.close(),
  };
}

const problem =
  (status: number, headers: Record<string, string> = {}) =>
  () =>
    new Response("{}", { status, headers });

function open(deps: LiveDeps) {
  const statuses: LiveStatus[] = [];
  const samples: MetricsSample[] = [];
  const close = openLiveStream(
    "m1",
    { onSample: (sample) => samples.push(sample), onStatus: (status) => statuses.push(status) },
    deps,
  );
  return { statuses, samples, close, last: () => statuses.at(-1) };
}

describe("openLiveStream states", () => {
  test("connecting, then waiting for the first sample, then live", async () => {
    const live = stream();
    const w = world([live.response]);
    const s = open(w.deps);
    await settle();
    expect(s.statuses.map((status) => status.kind)).toEqual(["connecting", "waiting"]);
    live.send(good, 1);
    await settle();
    expect(s.last()).toEqual({ kind: "live" });
    expect(s.samples).toHaveLength(1);
    s.close();
  });

  test("an unreadable first sample fails at once, is reported, and is not retried", async () => {
    const live = stream();
    const w = world([live.response, stream().response]);
    const s = open(w.deps);
    await settle();
    live.send({ at: good.t, cpuPercent: 1, memoryUsedBytes: 1 });
    await settle();
    expect(s.last()).toEqual({ kind: "failed", reason: "unreadable", retryAt: null });
    expect(w.reports).toHaveLength(1);
    await w.advance(60_000);
    expect(w.requests).toHaveLength(1);
    s.close();
  });

  test("one bad sample after good ones is skipped; three in a row fail", async () => {
    const live = stream();
    const w = world([live.response]);
    const s = open(w.deps);
    await settle();
    live.send(good);
    live.send({ bad: true });
    live.send(good);
    await settle();
    expect(s.last()).toEqual({ kind: "live" });
    expect(s.samples).toHaveLength(2);
    live.send({ bad: 1 });
    live.send({ bad: 2 });
    live.send({ bad: 3 });
    await settle();
    expect(s.last()).toMatchObject({ kind: "failed", reason: "unreadable" });
    expect(s.samples).toHaveLength(2);
    s.close();
  });

  test("403 and 404 say no permission and stop", async () => {
    for (const status of [403, 404]) {
      const w = world([problem(status)]);
      const s = open(w.deps);
      await settle();
      expect(s.last()).toEqual({ kind: "failed", reason: "forbidden", retryAt: null });
      await w.advance(120_000);
      expect(w.requests).toHaveLength(1);
      s.close();
    }
  });

  test("401 renews the token once, then says no permission", async () => {
    const w = world([problem(401), problem(401)]);
    const s = open(w.deps);
    await settle();
    expect(s.last()).toMatchObject({ kind: "stalled", cause: "broken" });
    await w.advance(BACKOFF_MS[0]!);
    expect(s.last()).toMatchObject({ kind: "failed", reason: "forbidden" });
    expect(w.invalidated()).toBe(2);
    s.close();
  });

  test("429 waits for Retry-After, then tries again", async () => {
    const live = stream();
    const w = world([problem(429, { "Retry-After": "20" }), live.response]);
    const s = open(w.deps);
    await settle();
    const busy = s.last();
    expect(busy).toMatchObject({ kind: "failed", reason: "busy" });
    expect(busy?.kind === "failed" && busy.retryAt).toBe(1_000_000 + 20_000);
    await w.advance(19_000);
    expect(w.requests).toHaveLength(1);
    await w.advance(1_000);
    expect(w.requests).toHaveLength(2);
    expect(s.last()).toEqual({ kind: "waiting" });
    s.close();
  });

  test("503 says the machine is unreachable and backs off", async () => {
    const w = world([problem(503), problem(503)]);
    const s = open(w.deps);
    await settle();
    expect(s.last()).toMatchObject({ kind: "failed", reason: "offline" });
    await w.advance(BACKOFF_MS[0]!);
    expect(w.requests).toHaveLength(2);
    s.close();
  });

  test("an open stream with no sample for 10 s is a quiet stall; the values stay", async () => {
    const first = stream();
    const second = stream();
    const w = world([first.response, second.response]);
    const s = open(w.deps);
    await settle();
    first.send(good, 7);
    await settle();
    await w.advance(STALL_MS);
    expect(s.last()).toMatchObject({ kind: "stalled", cause: "quiet" });
    expect(s.samples).toHaveLength(1);
    await w.advance(BACKOFF_MS[0]!);
    expect(w.requests).toHaveLength(2);
    expect((w.requests[1]!.headers as Record<string, string>)["Last-Event-ID"]).toBe("7");
    // Reconnected but still quiet: no flicker back to 「等待」, and no stale countdown.
    expect(s.last()).toEqual({ kind: "stalled", cause: "quiet", retryAt: null });
    second.send(good);
    await settle();
    expect(s.last()).toEqual({ kind: "live" });
    s.close();
  });

  test("a request that never answers is a broken stall, not 「正在連線…」 forever", async () => {
    const w = world([]);
    const s = open(w.deps);
    await settle();
    expect(s.last()).toEqual({ kind: "connecting" });
    await w.advance(STALL_MS);
    expect(s.last()).toMatchObject({ kind: "stalled", cause: "broken" });
    s.close();
  });

  test("closing stops every timer and report", async () => {
    const w = world([problem(503)]);
    const s = open(w.deps);
    await settle();
    const count = s.statuses.length;
    s.close();
    await w.advance(120_000);
    expect(s.statuses).toHaveLength(count);
    expect(w.requests).toHaveLength(1);
  });
});

describe("retryAfterMs", () => {
  test("seconds or an HTTP date", () => {
    expect(retryAfterMs("20", 0)).toBe(20_000);
    expect(retryAfterMs(new Date(30_000).toUTCString(), 0)).toBe(30_000);
    expect(retryAfterMs("soon", 0)).toBeNull();
    expect(retryAfterMs(null, 0)).toBeNull();
  });
});

describe("liveLine", () => {
  test("normal states say nothing", () => {
    expect(liveLine({ kind: "connecting" }, null)).toBeNull();
    expect(liveLine({ kind: "waiting" }, null)).toBeNull();
    expect(liveLine({ kind: "live" }, null)).toBeNull();
  });
  test("a stall is a short word; detail and last update go behind ⓘ, no countdown", () => {
    const line = liveLine(
      { kind: "stalled", cause: "broken", retryAt: 1_004_200 },
      Date.parse("2026-12-06T02:03:04Z"),
    )!;
    expect(line.text).toBe("已中斷");
    expect(line.action).toBeUndefined();
    expect(line.info).toMatch(/最後更新 \d\d:03:04/);
    expect(line.text).not.toMatch(/秒/);
    expect(liveLine({ kind: "stalled", cause: "quiet", retryAt: null }, null)).toMatchObject({
      text: "資料延遲",
      action: "retry",
    });
  });
  test("failures are short words", () => {
    const failed = (reason: "forbidden" | "busy" | "offline" | "unreadable") =>
      liveLine({ kind: "failed", reason, retryAt: null }, null)!;
    for (const reason of ["forbidden", "busy", "offline", "unreadable"] as const)
      expect(failed(reason).text.length).toBeLessThanOrEqual(6);
    expect(failed("unreadable")).toMatchObject({ action: "reload", tone: "bad" });
  });
});
