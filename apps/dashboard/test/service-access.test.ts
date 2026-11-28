import { expect, test } from "bun:test";
import { canOpenRoute, canUseServices } from "../src/app/routes";

test("members open 實驗室服務 only; other admin pages stay with admins", () => {
  expect(canUseServices(["member"])).toBe(true);
  expect(canUseServices(["website:member"])).toBe(false);
  for (const path of ["/admin/apps", "/admin/routes"] as const) {
    expect(canOpenRoute(path, ["member"])).toBe(true);
    expect(canOpenRoute(path, ["website:editor"])).toBe(false);
  }
  for (const path of ["/admin/users", "/admin/system", "/admin/tokens", "/admin/nas"] as const) {
    expect(canOpenRoute(path, ["member"])).toBe(false);
    expect(canOpenRoute(path, ["admin"])).toBe(true);
  }
  expect(canOpenRoute("/apps", [])).toBe(true);
});

test("服務狀態 is a 實驗室服務 page for members and administrators, not for role-less accounts", () => {
  expect(canOpenRoute("/status", ["member"])).toBe(true);
  expect(canOpenRoute("/status", ["admin"])).toBe(true);
  expect(canOpenRoute("/status", [])).toBe(false);
  expect(canOpenRoute("/status", ["website:editor"])).toBe(false);
});
