import { afterEach, describe, expect, test } from "bun:test";
import { navTree } from "../src/app/navigation";
import { createAvailability, probeConnect } from "../src/features/connect/lib/availability";

const answer = (status: number) => (async () => new Response(null, { status })) as typeof fetch;

describe("Connect availability probe", () => {
  test("only a 2xx from /healthz means up", async () => {
    expect(await probeConnect(answer(200), "https://c")).toBe(true);
    expect(await probeConnect(answer(204), "https://c")).toBe(true);
    expect(await probeConnect(answer(401), "https://c")).toBe(false);
    expect(await probeConnect(answer(404), "https://c")).toBe(false);
    expect(await probeConnect(answer(503), "https://c")).toBe(false);
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await probeConnect(offline, "https://c")).toBe(false);
  });

  test("one unauthenticated GET, no credentials, no token", async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const recording = (async (url: string, init?: RequestInit) => {
      seen.push({ url, init });
      return Response.json({ ok: true });
    }) as unknown as typeof fetch;
    expect(await probeConnect(recording, "https://connect.example.test")).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("https://connect.example.test/healthz");
    expect(seen[0]!.init?.credentials).toBe("omit");
    expect(JSON.stringify(seen[0]!.init?.headers)).not.toContain("Authorization");
  });
});

describe("availability store", () => {
  const storage = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
  };
  afterEach(() => storage.clear());

  test("probes once for the app's lifetime and notifies subscribers", async () => {
    let calls = 0;
    const store = createAvailability(async () => {
      calls++;
      return true;
    });
    let notified = 0;
    store.subscribe(() => notified++);
    expect(store.get()).toBe("unknown");
    await Promise.resolve();
    await Promise.resolve();
    expect(store.get()).toBe("up");
    store.get();
    store.subscribe(() => undefined);
    expect(calls).toBe(1);
    expect(notified).toBe(1);
  });

  test("an up answer is remembered for the browser session; a down one is not", async () => {
    const down = createAvailability(async () => false);
    down.get();
    await Promise.resolve();
    await Promise.resolve();
    expect(down.get()).toBe("down");
    expect(storage.size).toBe(0);

    createAvailability(async () => true).get();
    await Promise.resolve();
    await Promise.resolve();
    let probed = false;
    const later = createAvailability(async () => (probed = true));
    expect(later.get()).toBe("up");
    expect(probed).toBe(false);
  });
});

describe("實驗室服務 nav", () => {
  const paths = (connect: "unknown" | "up" | "down", context: "workspace" | "console") =>
    navTree(context, { roles: ["member", "admin"], connect })
      .flatMap((group) => group.items)
      .map((item) => item.path);
  test("HsuLab Connect is hidden until Connect answers, without moving the other entries", () => {
    for (const context of ["workspace", "console"] as const) {
      const up = paths("up", context);
      const base = context === "console" ? "/admin/connect" : "/connect";
      expect(up).toContain(base);
      for (const state of ["unknown", "down"] as const)
        expect(paths(state, context)).toEqual(up.filter((path) => path !== base));
    }
  });
});
