import { describe, expect, test } from "bun:test";
import { machineRelation, reachesMachine } from "../src/features/connect/machines/relation";

describe("machineRelation", () => {
  test("a lab administrator with SSH is a lab machine, not shared with them", () => {
    const machine = {
      kind: "LAB" as const,
      mine: false,
      permissions: ["SSH" as const],
      grantId: "admin",
    };
    expect(machineRelation(machine)).toBe("lab");
  });

  test("a lab member with no permissions is a lab machine", () => {
    const machine = { kind: "LAB" as const, mine: false, permissions: [] as const, grantId: null };
    expect(machineRelation(machine)).toBe("lab");
  });

  test("a lab machine granted to a member is still a lab machine", () => {
    const machine = {
      kind: "LAB" as const,
      mine: false,
      permissions: ["VIEW" as const],
      grantId: "g1",
    };
    expect(machineRelation(machine)).toBe("lab");
  });

  test("a personal machine shared with me is shared", () => {
    const machine = { kind: "PERSONAL" as const, mine: false, permissions: ["SSH" as const] };
    expect(machineRelation(machine)).toBe("shared");
    expect(machineRelation({ ...machine, grantId: "g2" })).toBe("shared");
  });

  test("a personal machine granted through a grant without listed permissions is shared", () => {
    const machine = {
      kind: "PERSONAL" as const,
      mine: false,
      permissions: [] as const,
      grantId: "g3",
    };
    expect(machineRelation(machine)).toBe("shared");
  });

  test("the administrator's own personal machine without grant is not shared", () => {
    const machine = {
      kind: "PERSONAL" as const,
      mine: false,
      permissions: [] as const,
      grantId: "admin",
    };
    expect(machineRelation(machine)).toBe("other");
  });

  test("my own personal machine is own, even with permissions listed", () => {
    const machine = {
      kind: "PERSONAL" as const,
      mine: true,
      permissions: ["SSH" as const],
      grantId: "owner",
    };
    expect(machineRelation(machine)).toBe("own");
  });
});

describe("reachesMachine", () => {
  test("own, shared and lab machines with a listed permission are reachable", () => {
    expect(reachesMachine({ mine: true, permissions: [] })).toBe(true);
    expect(reachesMachine({ mine: false, permissions: ["VIEW"] })).toBe(true);
  });

  test("a lab machine without any permission is not reachable", () => {
    expect(reachesMachine({ mine: false, permissions: [] })).toBe(false);
  });
});
