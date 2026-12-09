import { describe, expect, test } from "bun:test";
import { adminState, adminSummary } from "../src/features/connect/machines/admins";

// PROTOCOL.md 12.28: the administrator controls as the 分享 row and the admins page read them.
describe("administrator access", () => {
  const machine = {
    adminAccess: null,
    policy: null,
    sshd: null,
    policyVersion: 5,
    appliedPolicyVersion: 5,
  } as unknown as Parameters<typeof adminState>[0];

  test("root is its own control and the summary names each", () => {
    const state = adminState(machine, ["lab", "root"], true);
    expect(state.accounts).toEqual(["lab"]);
    expect(state.root).toBe(true);
    expect(adminSummary(state)).toBe("SSH · root · 服務");
    expect(adminSummary(adminState(machine, [], false))).toBe("關閉");
    expect(adminSummary(adminState(machine, ["lab"], false))).toBe("SSH");
  });

  test("root is offered only when the machine reported sshd allows it", () => {
    expect(adminState(machine, [], false).rootLogin).toBeNull();
    const reported = { ...machine, sshd: { rootLogin: "refused" } } as typeof machine;
    expect(adminState(reported, [], false).rootLogin).toBe("refused");
  });

  test("a signed version the machine has not applied is pending", () => {
    expect(adminState(machine, [], false).pending).toBe(false);
    expect(adminState({ ...machine, appliedPolicyVersion: 4 }, [], false).pending).toBe(true);
  });
});
