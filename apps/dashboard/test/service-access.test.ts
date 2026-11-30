import { expect, test } from "bun:test";
import { bottomNav, canOpenRoute, canUseServices, serviceNav } from "../src/app/routes";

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

test("服務狀態 opens for members and administrators, not for role-less accounts", () => {
  expect(canOpenRoute("/status", ["member"])).toBe(true);
  expect(canOpenRoute("/status", ["admin"])).toBe(true);
  expect(canOpenRoute("/status", [])).toBe(false);
  expect(canOpenRoute("/status", ["website:editor"])).toBe(false);
});

test("服務狀態 sits in the bottom group: last under 管理 for admins, alone for members", () => {
  expect(serviceNav.some((item) => item.path === "/status")).toBe(false);
  const admin = bottomNav(true);
  expect(admin.title).toBe("管理");
  expect(admin.items.at(-1)?.path).toBe("/status");
  const member = bottomNav(false);
  expect(member.items.map((item) => item.path)).toEqual(["/status"]);
});
