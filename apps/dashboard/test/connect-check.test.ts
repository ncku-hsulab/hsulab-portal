import { expect, test } from "bun:test";
import type { MachineDetail } from "../src/features/connect/api/types";
import { checkLogin, checkPort } from "../src/features/connect/network/check";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import type { MeshGrant } from "../src/features/connect/signing/mesh";

const smb = { proto: "TCP" as const, from: 445, to: 445 };
const node = (id: string, owner: string, address: string | null = "10.77.1.5") => ({
  id,
  name: id,
  owner,
  kind: owner ? ("PERSONAL" as const) : ("LAB" as const),
  address,
  online: true,
  canOpen: true,
});
const network: NetworkSnapshot = {
  nodes: [
    node("nas", ""),
    node("new", "", null),
    node("pc", "chen"),
    node("old", "chen", null),
    node("mac", "amy"),
  ],
  selectors: [
    { id: "role", type: "role", label: "成員", members: ["pc"] },
    { id: "user", type: "user", label: "chen", members: ["pc"] },
    { id: "own", type: "owner-machines", label: "同帳號", members: ["pc"] },
    { id: "gate", type: "gateway", label: "", members: ["gateway"] },
  ],
  grants: [
    { to: "nas", selector: "role", ports: [smb], ssh: false },
    { to: "nas", selector: "user", ports: "all", ssh: false },
    { to: "nas", selector: "gate", ports: [smb], ssh: false },
    { to: "pc", selector: "own", ports: "all", ssh: false },
  ],
};
const chen = { id: "chen-id", username: "chen" };
const rule = (grantee: object, more: Partial<MeshGrant> = {}) =>
  ({ id: "r", grantee, ports: [smb], startsAt: "2026-12-01T00:00:00Z", ...more }) as MeshGrant;
const ask = (more: Partial<Parameters<typeof checkPort>[0]> = {}) =>
  checkPort({
    network,
    person: chen,
    machineId: "nas",
    range: smb,
    rules: null,
    roleNames: new Map([["role-id", "成員"]]),
    ...more,
  });

test("a port is open through every share that covers it, and only from joined computers", () => {
  // Nobody here reads the rules: the ends are unknown, never made up.
  expect(ask()).toEqual({
    can: true,
    through: [
      { source: "角色 · 成員", from: ["pc"], end: undefined },
      { source: "直接分享", from: ["pc"], end: undefined },
    ],
  });
  expect(ask({ range: { ...smb, from: 80, to: 80 } })).toMatchObject({
    through: [{ source: "直接分享" }],
  });
});

test("a no says what is missing", () => {
  expect(ask({ person: { id: "amy-id", username: "amy" } })).toEqual({ can: false, why: "share" });
  expect(ask({ person: { id: "x", username: "nobody" } })).toEqual({ can: false, why: "computer" });
  expect(ask({ machineId: "new" })).toEqual({ can: false, why: "closed" });
  // The machine itself is not another computer to come from.
  expect(ask({ machineId: "pc" })).toEqual({ can: false, why: "computer" });
});

test("the end comes from the signed rules, the latest of several", () => {
  const rules = [
    rule({ type: "role", id: "role-id" }, { expiresAt: "2027-01-01T00:00:00Z" }),
    rule({ type: "user", id: "chen-id" }, { expiresAt: "2027-01-01T00:00:00Z" }),
    rule({ type: "user", id: "chen-id" }, { expiresAt: "2027-02-01T00:00:00Z" }),
    rule({ type: "user", id: "amy-id" }),
  ];
  const ends = (list: MeshGrant[]) => {
    const answer = ask({ rules: list });
    return answer?.can ? answer.through.map((item) => item.end) : [];
  };
  expect(ends(rules)).toEqual(["2027-01-01T00:00:00Z", "2027-02-01T00:00:00Z"]);
  expect(ends([...rules, rule({ type: "user", id: "chen-id" })])[1]).toBeNull();
  // A rule for one computer does not end the share.
  expect(ends([rule({ type: "user", id: "chen-id" }, { deviceKey: "k" })])[1]).toBeUndefined();
});

const grant = (more: object = {}) => ({
  id: "g",
  grantee: { type: "user", id: "chen-id" },
  permissions: ["VIEW", "SSH"],
  sshAccounts: ["chen"],
  deviceKeyId: null,
  expiresAt: null,
  revokedAt: null,
  granteeUsername: "chen",
  ...more,
});
const machine = (grants: object[], admins: string[] = []) =>
  ({
    id: "nas",
    services: [],
    grants,
    reductions: [],
    policyVersion: 1,
    sshd: null,
    policy: {
      ssh: {
        enabled: true,
        portalCert: true,
        accountMap: [{ grantee: { type: "user", id: "chen-id" }, accounts: ["chen"] }],
        sharedServer: { enabled: false, groups: [] },
      },
      adminsAllowed: { tunnel: false, sshAccounts: admins },
      signers: [],
    },
  }) as unknown as MachineDetail;
const terminal = (...sshAccounts: string[]) => ({
  joined: true,
  renewed: false,
  grants: [rule({ type: "web-terminal" }, { sshAccounts })],
});

test("a login needs the account, the terminal's permission and a share that is still there", () => {
  const login = (grants: object[], mesh: Parameters<typeof checkLogin>[0]["mesh"]) =>
    checkLogin({ machine: machine(grants), mesh, person: chen, admin: false });
  const end = "2099-01-01T00:00:00Z";
  expect(login([grant({ expiresAt: end })], terminal("chen"))).toEqual({
    can: true,
    through: [{ source: "直接分享", from: [], end }],
  });
  expect(login([grant()], terminal("other"))).toEqual({ can: false, why: "login" });
  expect(login([grant({ revokedAt: end })], terminal("chen"))).toEqual({
    can: false,
    why: "login",
  });
  expect(login([grant({ deviceKeyId: "k" })], terminal("chen"))).toEqual({
    can: false,
    why: "login",
  });
  expect(login([grant()], { ...terminal("chen"), renewed: true })).toEqual({
    can: false,
    why: "closed",
  });
  // Someone who does not read the rules gets no answer, not a no.
  expect(login([grant()], null)).toBeNull();
});

test("administrators log in as the machine's accounts for them; unknown is not a no", () => {
  const login = (admin: boolean | null) =>
    checkLogin({ machine: machine([], ["root"]), mesh: terminal("root"), person: chen, admin });
  expect(login(true)).toMatchObject({ can: true, through: [{ source: "Portal 管理員" }] });
  expect(login(false)).toEqual({ can: false, why: "login" });
  expect(login(null)).toBeNull();
});
