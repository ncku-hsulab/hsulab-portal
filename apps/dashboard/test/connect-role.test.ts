import { describe, expect, test } from "bun:test";
import type { MachineDetail } from "../src/features/connect/api/types";
import type { Viewer } from "../src/features/connect/connect-page";
import { memberFallback, roleOf } from "../src/features/connect/machines/role";

const me = "00000000-0000-4000-8000-0000000000aa";
const friend = "00000000-0000-4000-8000-0000000000bb";
const admin: Viewer = { id: me, username: "lin", isAdmin: true };
const member: Viewer = { id: me, username: "lin", isAdmin: false };

/** Only the fields roleOf reads; the rest of MachineDetail is not used here. */
function machine(partial: Partial<MachineDetail>): MachineDetail {
  return {
    kind: "PERSONAL",
    mine: false,
    permissions: [],
    ownerUserId: friend,
    policy: null,
    grants: [],
    ...partial,
  } as unknown as MachineDetail;
}

/** Someone else's personal machine with a grant to the viewer (the 分享給我 case). */
const shared = machine({
  permissions: ["VIEW", "SSH"],
  canSign: false,
  grants: [{ id: "g", grantee: { type: "user", id: me } }] as MachineDetail["grants"],
});

describe("roleOf", () => {
  test("a lab machine is managed by an administrator in every view", () => {
    const lab = machine({ kind: "LAB", ownerUserId: null, mine: false, canSign: false });
    expect(roleOf(lab, admin, "console")).toMatchObject({ manage: true, administering: false });
    expect(roleOf(lab, admin, "workspace")).toMatchObject({ manage: true, administering: false });
    expect(roleOf(lab, member, "workspace").manage).toBe(false);
  });

  test("a lab machine's signer manages it, whatever the view", () => {
    const lab = machine({ kind: "LAB", canSign: true });
    expect(roleOf(lab, member, "workspace")).toMatchObject({ sign: true, manage: true });
  });

  test("the owner of a personal machine manages it in both views", () => {
    const own = machine({ mine: true, ownerUserId: me, canSign: true });
    expect(roleOf(own, admin, "workspace")).toMatchObject({ manage: true, administering: false });
    expect(roleOf(own, admin, "console")).toMatchObject({ manage: true, administering: false });
    expect(roleOf(own, member, "workspace").manage).toBe(true);
  });

  test("a grantee of someone else's personal machine sees the member view, even as an administrator", () => {
    const role = roleOf(shared, admin, "workspace");
    expect(role).toEqual({ sign: false, manage: false, grantee: true, administering: false });
  });

  test("an administrator opening someone else's personal machine from the console manages it, and says so", () => {
    const role = roleOf(shared, admin, "console");
    expect(role).toEqual({ sign: false, manage: true, grantee: true, administering: true });
  });

  test("an administrator without a grant still manages it from the console only", () => {
    const stranger = machine({ canSign: undefined, policy: null, grants: [] });
    expect(roleOf(stranger, admin, "console")).toMatchObject({ manage: true, administering: true });
    expect(roleOf(stranger, admin, "workspace")).toMatchObject({
      manage: false,
      administering: false,
    });
  });

  test("a non-administrator never manages someone else's personal machine", () => {
    expect(roleOf(shared, member, "console").manage).toBe(false);
  });

  test("a co-signer keeps the signer's power in both views; the administrator's note shows only in the console", () => {
    const signer = machine({ canSign: true, grants: [] });
    expect(roleOf(signer, member, "workspace")).toMatchObject({
      sign: true,
      manage: true,
      administering: false,
    });
    expect(roleOf(signer, admin, "console")).toMatchObject({
      sign: true,
      manage: true,
      administering: true,
    });
  });

  test("the signer list pins the viewer when Connect does not say canSign", () => {
    const pinned = machine({
      canSign: undefined,
      policy: { signers: [{ userId: me }] } as unknown as MachineDetail["policy"],
    });
    expect(roleOf(pinned, member, "workspace").sign).toBe(true);
  });

  test("the workspace is the default view", () => {
    expect(roleOf(shared, admin).manage).toBe(false);
  });
});

describe("memberFallback", () => {
  const member = roleOf(shared, admin, "workspace");
  const manager = roleOf(shared, admin, "console");
  const none = { sign: false, manage: false, grantee: false, administering: false };

  test("a manager sees every page", () => {
    for (const page of ["access", "history", "people", "person", "settings", "ssh"] as const)
      expect(memberFallback(page, manager)).toBeNull();
  });

  test("a member is sent from management pages, and keeps the pages they have", () => {
    expect(memberFallback("access", member)).toBe("overview");
    expect(memberFallback("history", member)).toBe("overview");
    expect(memberFallback("activity", member)).toBe("overview");
    expect(memberFallback("settings", member)).toBe("overview");
    expect(memberFallback("people", member)).toBe("ssh");
    expect(memberFallback("person", member)).toBe("ssh");
    expect(memberFallback("ssh", member)).toBeNull();
    expect(memberFallback("services", member)).toBeNull();
    expect(memberFallback("service", member)).toBeNull();
    expect(memberFallback("confirm", member)).toBeNull();
  });

  test("a viewer with no grant only sees the request-access overview", () => {
    expect(memberFallback("overview", none)).toBeNull();
    expect(memberFallback("ssh", none)).toBe("overview");
    expect(memberFallback("services", none)).toBe("overview");
  });
});
