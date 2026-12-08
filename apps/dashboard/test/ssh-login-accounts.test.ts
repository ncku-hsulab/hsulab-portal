import { describe, expect, test } from "bun:test";
import { accountChoices, localAccountExists } from "../src/features/connect/machines/ssh-people";
import type { MachineDetail } from "../src/features/connect/api/types";

type Sshd = NonNullable<MachineDetail["sshd"]>;
const sshdOf = (patch: Partial<Sshd>) =>
  ({
    listening: true,
    hostKeys: true,
    accounts: [],
    loginAccounts: null,
    reportedAt: null,
    ...patch,
  }) as Sshd;
const machineWith = (sshd: Sshd | null) => ({ sshd }) as Pick<MachineDetail, "sshd">;

describe("local login accounts in the sheet", () => {
  const person = { accounts: ["nckusoc"], system: "", missing: [] as string[] };

  test("the same-name account comes first, even when the machine does not have it", () => {
    const machine = machineWith(
      sshdOf({
        accounts: [{ username: "henry753951", exists: false, system: false }],
        loginAccounts: ["alice", "nckusoc"],
      }),
    );
    const choices = accountChoices(machine, { ...person, accounts: [] }, "henry753951", []);
    expect(choices.map((choice) => choice.name)).toEqual(["henry753951", "alice", "nckusoc"]);
    expect(choices[0]).toEqual({ name: "henry753951", missing: true });
    expect(choices.slice(1).every((choice) => !choice.missing)).toBe(true);
  });

  test("hsulabd's login list is offered, deduplicated against the same-name and current accounts", () => {
    const machine = machineWith(sshdOf({ loginAccounts: ["henry753951", "nckusoc", "lab"] }));
    const choices = accountChoices(machine, person, "henry753951", ["lab"]);
    expect(choices.map((choice) => choice.name)).toEqual(["henry753951", "nckusoc", "lab"]);
    expect(choices.some((choice) => choice.missing)).toBe(false);
  });

  test("an older daemon keeps the earlier choices: no login list, no list-based missing marks", () => {
    const machine = machineWith(sshdOf({ accounts: [] }));
    const choices = accountChoices(machine, { ...person, accounts: [] }, "henry753951", ["lab"]);
    expect(choices).toEqual([
      { name: "henry753951", missing: false },
      { name: "lab", missing: false },
    ]);
  });

  test("a mapped system account is checked by hsulabd's own answer, not by the login list", () => {
    const machine = machineWith(
      sshdOf({
        accounts: [{ username: "root", exists: true, system: true }],
        loginAccounts: ["alice"],
      }),
    );
    expect(localAccountExists(machine, "root")).toBe(true);
    expect(localAccountExists(machine, "alice")).toBe(true);
    expect(localAccountExists(machine, "ghost")).toBe(false);
    expect(localAccountExists(machineWith(sshdOf({})), "ghost")).toBeNull();
  });

  test("a system account on the machine is never offered as the same-name account", () => {
    // The person's HsuLab name is a system account on the machine: no same-name row, and no choice at all.
    const machine = machineWith(sshdOf({ loginAccounts: ["daemon"] }));
    const choices = accountChoices(
      machine,
      { accounts: [], system: "daemon", missing: [] },
      "",
      [],
    );
    expect(choices).toEqual([]);
  });
});
