import { describe, expect, test } from "bun:test";
import { classifyAddress, sortAddresses } from "../src/features/connect/machines/addresses";
import { sshdProblems, sshPeople } from "../src/features/connect/machines/ssh-people";
import type { MachineDetail } from "../src/features/connect/api/types";

describe("machine addresses", () => {
  test("names the network when the address shows it", () => {
    expect(classifyAddress("10.70.20.5").kind).toBe("lan");
    expect(classifyAddress("192.168.1.23").kind).toBe("lan");
    expect(classifyAddress("172.20.0.1").kind).toBe("lan");
    expect(classifyAddress("100.96.12.5").kind).toBe("vpn");
    expect(classifyAddress("140.116.0.5").kind).toBe("public");
    expect(classifyAddress("169.254.3.4").kind).toBe("link-local");
    expect(classifyAddress("fe80::1%en0")).toMatchObject({ family: 6, kind: "link-local" });
    expect(classifyAddress("fdec:19e3::5").kind).toBe("lan");
    expect(classifyAddress("2001:db8::1").kind).toBe("public");
    expect(classifyAddress("10.0.0.1/24").address).toBe("10.0.0.1");
  });

  test("IPv4 first, LAN before public, link-local last, duplicates once", () => {
    const sorted = sortAddresses([
      "fe80::1",
      "2001:db8::1",
      "140.116.0.5",
      "fdec::5",
      "10.70.20.5",
      "10.70.20.5",
    ]).map((item) => item.address);
    expect(sorted).toEqual(["10.70.20.5", "140.116.0.5", "fdec::5", "2001:db8::1", "fe80::1"]);
  });
});

describe("SSH login accounts", () => {
  const owner = "00000000-0000-4000-8000-000000000001";
  const friend = "00000000-0000-4000-8000-000000000002";
  const gone = "00000000-0000-4000-8000-000000000003";
  const grant = (id: string, extra: Partial<MachineDetail["grants"][number]>) =>
    ({
      id: `g-${id}`,
      grantee: { type: "user", id, chainRootKeyId: "sha256:f" },
      permissions: ["SSH"],
      sshAccounts: [],
      expiresAt: null,
      revokedAt: null,
      granteeUsername: id === friend ? "xiaoming" : "",
      ...extra,
    }) as MachineDetail["grants"][number];
  const machine = {
    ownerUserId: owner,
    ownerUsername: "hsu",
    policy: {
      signers: [{ userId: owner, name: "許老師", username: "", chainRootKeyId: "sha256:o" }],
    },
    grants: [
      grant(friend, { sshAccounts: ["xiaoming"] }),
      grant(gone, { revokedAt: "2026-12-01T00:00:00Z" }),
    ],
  } as unknown as MachineDetail;
  const map = (id: string, accounts: string[]) => ({
    grantee: { type: "user" as const, id },
    accounts,
  });

  test("without a mapping each person gets the same-name account; owner first, ended grants out", () => {
    const people = sshPeople(machine, { accountMap: [] });
    expect(
      people.map((person) => [person.userId, person.username, person.accounts, person.implicit]),
    ).toEqual([
      [owner, "hsu", ["hsu"], true],
      [friend, "xiaoming", ["xiaoming"], true],
    ]);
  });

  test("no same-name default when it is removed, reserved, or not what the grant names", () => {
    const removal = {
      id: "r",
      kind: "remove_grantee_account",
      target: `${owner}:hsu`,
    } as never;
    const rootOwner = { ...machine, ownerUsername: "root" } as MachineDetail;
    expect(sshPeople(machine, { accountMap: [], reductions: [removal] })[0]!.accounts).toEqual([]);
    expect(sshPeople(rootOwner, { accountMap: [] })[0]!.accounts).toEqual([]);
    const narrowed = {
      ...machine,
      grants: [grant(friend, { sshAccounts: ["lab"] })],
    } as MachineDetail;
    expect(sshPeople(narrowed, { accountMap: [] })[1]!.accounts).toEqual([]);
  });

  test("a grantee gets only the accounts both the map and the grant name", () => {
    const people = sshPeople(machine, {
      accountMap: [map(owner, ["hsu"]), map(friend, ["xiaoming", "root"])],
    });
    expect(people.map((person) => person.accounts)).toEqual([["hsu"], ["xiaoming"]]);
  });
});

describe("OpenSSH on the machine", () => {
  const report = (listening: boolean, hostKeys: boolean) => ({
    listening,
    hostKeys,
    accounts: [],
    reportedAt: null,
  });
  test("names the Mac setting, or sshd, and says nothing before a report", () => {
    expect(sshdProblems({ os: "macOS 26.1", sshd: report(false, false) })).toEqual([
      { title: "遠端登入沒有開啟", fix: "系統設定 › 一般 › 共享 › 遠端登入" },
    ]);
    expect(sshdProblems({ os: "Ubuntu 24.04", sshd: report(false, true) })[0]!.title).toBe(
      "sshd 沒有執行",
    );
    expect(sshdProblems({ os: "Ubuntu 24.04", sshd: report(true, false) })[0]!.title).toContain(
      "主機金鑰",
    );
    expect(sshdProblems({ os: "Ubuntu 24.04", sshd: report(true, true) })).toEqual([]);
    expect(sshdProblems({ os: "Ubuntu 24.04", sshd: null })).toEqual([]);
  });

  test("marks missing accounts; a system name or _name is never the default", () => {
    const owner = "00000000-0000-4000-8000-000000000009";
    const base = {
      ownerUserId: owner,
      grants: [],
      policy: { signers: [{ userId: owner, name: "A", username: "", chainRootKeyId: "r" }] },
    };
    const at = (
      username: string,
      accounts: { username: string; exists: boolean; system: boolean }[],
    ) =>
      sshPeople(
        {
          ...base,
          ownerUsername: username,
          sshd: { ...report(true, true), accounts },
        } as unknown as MachineDetail,
        { accountMap: [] },
      )[0]!;
    const missing = at("hsu", [{ username: "hsu", exists: false, system: false }]);
    expect([missing.missing, missing.presence]).toEqual([["hsu"], "missing"]);
    expect(at("hsu", [{ username: "hsu", exists: true, system: false }]).presence).toBe("found");
    // No report for the account (an older hsulabd, or none yet): 未回報, never 找不到.
    expect(at("hsu", []).presence).toBe("unreported");
    const system = at("backup", [{ username: "backup", exists: true, system: true }]);
    expect([system.accounts, system.system, system.presence]).toEqual([[], "backup", null]);
    expect(at("_svc", []).accounts).toEqual([]);
  });
});
