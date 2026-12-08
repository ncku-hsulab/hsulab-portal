import { describe, expect, test } from "bun:test";
import type { Capability } from "../src/features/connect/api/types";
import {
  accessOf,
  redirectOf,
  visibleTabs,
  type AccessFacts,
} from "../src/features/connect/machines/capabilities";
import { ownerDisabledOf } from "../src/features/connect/machines/owner-status";

const lin = { id: "lin", username: "lin", isAdmin: false };
const admin = { ...lin, isAdmin: true };

/** A personal machine owned by someone else, shared with nobody. */
const stranger = (capabilities: Capability[]): AccessFacts => ({
  kind: "PERSONAL",
  mine: false,
  permissions: [],
  grantId: null,
  capabilities,
});
/** A personal machine granted to me with VIEW (a member). */
const grantee: AccessFacts = {
  kind: "PERSONAL",
  mine: false,
  permissions: ["VIEW"],
  grantId: "grant-1",
  capabilities: ["view_all"],
};
const owned: AccessFacts = {
  kind: "PERSONAL",
  mine: true,
  permissions: [],
  grantId: "owner",
  capabilities: ["view_all", "reduce", "sign", "approve", "handover"],
};
const lab: AccessFacts = {
  kind: "LAB",
  mine: false,
  permissions: [],
  grantId: "admin",
  capabilities: ["view_all", "reduce", "approve", "handover"],
};

describe("access to a machine", () => {
  test("the owner of a personal machine sees every tab and may hand it over", () => {
    const access = accessOf(owned, lin, "workspace");
    expect(visibleTabs(access)).toEqual([
      "overview",
      "services",
      "access",
      "ssh",
      "activity",
      "settings",
    ]);
    expect(redirectOf("handover", access)).toBeNull();
    expect(access.administering).toBe(false);
  });

  test("a grantee sees 概覽, 服務 and SSH, and is sent away from manager pages", () => {
    const access = accessOf(grantee, lin, "workspace");
    expect(visibleTabs(access)).toEqual(["overview", "services", "ssh"]);
    expect(redirectOf("access", access)).toBe("overview");
    expect(redirectOf("people", access)).toBe("ssh");
    expect(redirectOf("services", access)).toBeNull();
  });

  test("an administrator's view of someone else's personal machine is a stranger's in 我的工作區", () => {
    // The server grants an administrator view_all and reduce on every machine; the workspace lens
    // drops both because nothing of this machine is theirs (the console keeps them).
    const access = accessOf(stranger(["view_all", "reduce"]), admin, "workspace");
    expect(visibleTabs(access)).toEqual([]);
    expect(redirectOf("settings", access)).toBe("overview");
    expect(redirectOf("overview", access)).toBeNull();
    expect(access.administering).toBe(false);
  });

  test("the same machine in 管理主控台 keeps the administrator's view and says so", () => {
    const access = accessOf(stranger(["view_all", "reduce"]), admin, "console");
    expect(visibleTabs(access)).toEqual([
      "overview",
      "services",
      "access",
      "ssh",
      "activity",
      "settings",
    ]);
    expect(access.administering).toBe(true);
    expect(redirectOf("handover", access)).toBe("overview");
  });

  test("a lab administrator manages a lab machine in either view", () => {
    for (const scope of ["workspace", "console"] as const) {
      const access = accessOf(lab, admin, scope);
      expect(access.can("handover")).toBe(true);
      expect(access.administering).toBe(false);
    }
  });

  test("a viewer with no access sees only 概覽", () => {
    const access = accessOf(stranger([]), lin, "workspace");
    expect(visibleTabs(access)).toEqual([]);
    expect(redirectOf("overview", access)).toBeNull();
    expect(redirectOf("ssh", access)).toBe("overview");
  });

  test("handover is only ever the owner's or a lab administrator's", () => {
    expect(accessOf(grantee, lin, "workspace").can("handover")).toBe(false);
    expect(redirectOf("handover", accessOf(grantee, lin, "workspace"))).toBe("overview");
  });
});

describe("owner status in the console", () => {
  test("a personal machine whose owner is not active is flagged", () => {
    const statuses = new Map([["owner-1", "DISABLED"]]);
    expect(ownerDisabledOf({ kind: "PERSONAL", ownerUserId: "owner-1" }, statuses)).toBe(true);
  });

  test("an active owner, a lab machine, and an unknown status are not flagged", () => {
    const statuses = new Map([
      ["owner-1", "ACTIVE"],
      ["owner-2", "DISABLED"],
    ]);
    expect(ownerDisabledOf({ kind: "PERSONAL", ownerUserId: "owner-1" }, statuses)).toBe(false);
    expect(ownerDisabledOf({ kind: "LAB", ownerUserId: "owner-2" }, statuses)).toBe(false);
    expect(ownerDisabledOf({ kind: "PERSONAL", ownerUserId: "unknown" }, statuses)).toBe(false);
  });
});
