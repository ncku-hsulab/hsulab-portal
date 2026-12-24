import { expect, test } from "bun:test";
import { sshRule } from "../src/features/connect/network/model";
import { requestable } from "../src/features/connect/requests/draft";
import { redirectFor } from "../src/app/routes";
import { connectPath, parseConnectView, consolePath } from "../src/features/connect/views";

test("Network routing round trips in both scopes", () => {
  for (const base of ["/connect", "/admin/connect"] as const) {
    const path = base + "/network";
    const view = parseConnectView(path, "", base);
    expect(view.name).toBe("network");
    expect(base === "/connect" ? connectPath(view) : consolePath(view)).toBe(path);
  }
  expect(connectPath(parseConnectView("/connect/services"))).toBe("/connect/services");
  expect(consolePath(parseConnectView("/admin/connect/check", "", "/admin/connect"))).toBe(
    "/admin/connect/check",
  );
  // 檢查存取 is an administrator's: the workspace has no such page.
  expect(parseConnectView("/connect/check")).toEqual({ name: "machines", scope: "mine" });
  expect(redirectFor("/connect/shared", [])).toBe("/connect/services");
});
test("port 22 alone does not mean SSH", () => {
  const tcp = (from: number, to = from) => ({ proto: "TCP" as const, from, to });
  expect(sshRule({ ports: [tcp(20, 25)], ssh: false })).toBe("closed");
  expect(sshRule({ ports: "all", ssh: true })).toBe("open");
  expect(sshRule({ ports: [{ proto: "UDP", from: 22, to: 22 }], ssh: false })).toBeNull();
});
test("access is asked for only on a lab machine with something left to ask", () => {
  const machine = (id: string, more: object) =>
    ({ id, kind: "LAB", mine: false, canSign: false, permissions: [], ...more }) as never;
  const machines = [
    machine("gpu", {}),
    machine("full", { permissions: ["VIEW", "FORWARD", "SSH"] }),
    machine("managed", { canSign: true }),
    machine("friend", { kind: "PERSONAL" }),
  ];
  expect(requestable(machines, "gpu")?.id).toBe("gpu");
  for (const to of ["full", "managed", "friend", "unknown"])
    expect(requestable(machines, to)).toBeUndefined();
});
