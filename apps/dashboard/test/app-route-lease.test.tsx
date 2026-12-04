import { afterAll, beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AppRoute, AppRoutesOverview } from "../src/features/app-routes/client";
import { leaseLabel } from "../src/features/app-routes/lib/lease";

// The list toolbar reads its state from the URL query; a server render has no window.
const hadWindow = "window" in globalThis;
beforeAll(() => {
  if (!hadWindow)
    Object.assign(globalThis, { window: { location: { search: "", pathname: "/" } } });
});
afterAll(() => {
  if (!hadWindow) Reflect.deleteProperty(globalThis, "window");
});

const now = Date.parse("2026-11-29T10:00:00Z");

test("temporary routes show the time left until they are removed", () => {
  const lease = { kind: "TEMPORARY" as const, lastSeenAt: null, device: "lab-mac" };
  expect(leaseLabel({ ...lease, expiresAt: "2026-11-29T10:01:50Z" }, now)).toBe("臨時 · 剩 2 分鐘");
  expect(leaseLabel({ ...lease, expiresAt: "2026-11-29T09:59:00Z" }, now)).toBe("臨時 · 即將移除");
});

test("services show when their computer last reported", () => {
  const lease = { kind: "SERVICE" as const, expiresAt: null, device: null };
  expect(leaseLabel({ ...lease, lastSeenAt: "2026-11-29T09:59:40Z" }, now)).toBe(
    "服務 · 最後回報 剛剛",
  );
  expect(leaseLabel({ ...lease, lastSeenAt: "2026-11-29T09:57:00Z" }, now)).toBe(
    "服務 · 最後回報 3 分鐘前",
  );
  expect(leaseLabel({ ...lease, lastSeenAt: "2026-11-27T09:00:00Z" }, now)).toBe(
    "服務 · 最後回報 2 天前",
  );
});
