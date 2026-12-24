import { describe, expect, test } from "bun:test";
import type { MachineDetail } from "../src/features/connect/api/types";
import { checkAccess, type Question } from "../src/features/connect/network/check";
import { reason } from "../src/features/connect/network/check-page";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import type { MeshGrant } from "../src/features/connect/signing/mesh";

const smb = { proto: "TCP" as const, from: 445, to: 445 };
const ssh = { proto: "TCP" as const, from: 22, to: 22 };
const root = "sha256:now";
const before = "sha256:before";
const now = Date.parse("2026-12-25T00:00:00Z");
const day = (n: number) => new Date(now + n * 86_400_000).toISOString();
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
    node("laptop", "chen"),
    node("mac", "amy"),
  ],
  selectors: [
    { id: "role", type: "role", label: "成員", members: ["pc"] },
    { id: "user", type: "user", label: "chen", members: ["pc"] },
    { id: "own", type: "owner-machines", label: "同帳號", members: ["pc", "laptop"] },
    { id: "gate", type: "gateway", label: "", members: ["gateway"] },
  ],
  grants: [
    { to: "nas", selector: "role", ports: [smb], ssh: false },
    { to: "nas", selector: "user", ports: "all", ssh: true },
    { to: "nas", selector: "gate", ports: [smb], ssh: false },
    { to: "pc", selector: "own", ports: "all", ssh: false },
  ],
};
const rule = (grantee: object, more: Partial<MeshGrant> = {}) =>
  ({ id: "r", grantee, ports: [smb], startsAt: day(-1), idleExpiry: 30, ...more }) as MeshGrant;
const user = (more: Partial<MeshGrant> = {}, chain = root) =>
  rule({ type: "user", id: "chen-id", chainRootKeyId: chain }, more);
const role = (more: Partial<MeshGrant> = {}) => rule({ type: "role", id: "role-id" }, more);
const rules = (...grants: MeshGrant[]) => ({ joined: true, renewed: false, grants });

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
const signer = (chain = root) => ({ userId: "chen-id", username: "chen", chainRootKeyId: chain });
const machine = ({
  grants = [] as object[],
  admins = [] as string[],
  signers = [] as object[],
  chain = root as string | null,
  ...more
} = {}) =>
  ({
    id: "nas",
    name: "nas",
    kind: "LAB",
    online: true,
    os: "Linux",
    services: [],
    grants,
    reductions: [],
    policyVersion: 1,
    sshd: null,
    policy: {
      ssh: {
        enabled: true,
        portalCert: true,
        accountMap: chain
          ? [
              {
                grantee: { type: "user", id: "chen-id", chainRootKeyId: chain },
                accounts: ["chen"],
              },
            ]
          : [],
        sharedServer: { enabled: false, groups: [] },
      },
      adminsAllowed: { tunnel: false, sshAccounts: admins },
      signers,
    },
    ...more,
  }) as unknown as MachineDetail;

const chen = { id: "chen-id", username: "chen", root };
const ask = (more: Partial<Question> = {}) =>
  checkAccess({
    network,
    machine: machine(),
    person: chen,
    what: smb,
    mesh: null,
    roleNames: new Map([["role-id", "成員"]]),
    admin: false,
    now,
    ...more,
  });

describe("a port", () => {
  test("is open through every share that covers it, from the computers that joined", () => {
    expect(ask({ mesh: rules(role(), user({ ports: "all" })) })).toEqual({
      can: true,
      through: [
        { source: "角色 · 成員", from: ["pc"], end: null, idle: false },
        { source: "直接分享", from: ["pc"], end: null, idle: false },
      ],
    });
    expect(ask({ machine: machine({ id: "pc" }) })).toMatchObject({
      can: true,
      through: [{ source: "擁有者的機器", from: ["laptop"], idle: false }],
    });
  });

  test("a no says what is missing", () => {
    const amy = { id: "amy-id", username: "amy", root };
    expect(ask({ person: amy })).toEqual({ can: false, why: "share" });
    expect(ask({ person: { ...amy, username: "nobody" } })).toEqual({
      can: false,
      why: "computer",
    });
    expect(ask({ machine: machine({ id: "new" }) })).toEqual({ can: false, why: "closed" });
  });

  test("the end is the latest of the rules that let them in", () => {
    const ends = (...grants: MeshGrant[]) => {
      const answer = ask({ mesh: rules(...grants) });
      return answer.can === false ? [] : answer.through.map((item) => item.end);
    };
    const list = [
      role({ expiresAt: day(5) }),
      user({ expiresAt: day(5) }),
      user({ expiresAt: day(9) }),
    ];
    expect(ends(...list)).toEqual([day(5), day(9)]);
    expect(ends(...list, user())[1]).toBeNull();
    // A rule for one computer does not say when the share ends.
    expect(ends(user({ deviceKey: "k", expiresAt: day(9) }))[1]).toBeUndefined();
  });

  test("a share unused for 30 days may have stopped: never a plain yes", () => {
    const old = { startsAt: day(-45) };
    expect(ask({ mesh: rules(user(old), role(old)) })).toMatchObject({
      can: "unknown",
      why: "idle",
      through: [{ idle: true }, { idle: true }],
    });
    // Also with an end still to come; a rule signed since, or a role's without idle end, is enough.
    expect(ask({ mesh: rules(user({ ...old, expiresAt: day(9) })) }).can).toBe("unknown");
    expect(ask({ mesh: rules(user(old), user({ expiresAt: day(2) })) })).toMatchObject({
      can: true,
      through: [{}, { idle: false, end: day(2) }],
    });
    expect(ask({ mesh: rules(role({ ...old, idleExpiry: undefined }), user(old)) }).can).toBe(true);
    // A fresh rule for their old signing chain, or for one computer, says nothing of this one.
    expect(ask({ mesh: rules(user(old), user({}, before)) }).can).toBe("unknown");
    expect(ask({ mesh: rules(user(old), user({ deviceKey: "k" })) }).can).toBe("unknown");
  });

  test("rules nobody here reads leave it unknown, and say who reads them", () => {
    for (const mesh of [null, { ...rules(user()), renewed: true }]) {
      const answer = ask({ mesh });
      expect(answer).toMatchObject({ can: "unknown", why: "rules" });
      expect(reason(answer, "陳同學", machine({ kind: "PERSONAL" }))).toContain("請擁有者");
    }
  });
});

describe("SSH", () => {
  const terminal = (...sshAccounts: string[]) => rule({ type: "web-terminal" }, { sshAccounts });
  const login = (more: Partial<Question> & { on?: Parameters<typeof machine>[0] } = {}) =>
    ask({
      what: "ssh",
      machine: machine(more.on ?? { grants: [grant()] }),
      mesh: rules(terminal("chen", "root")),
      ...more,
    });

  test("a typed TCP 22 is the login, whatever the ports say", () => {
    // 全部連接埠 for the person, but hsulabd answers port 22 with a login.
    const all = { mesh: rules(user({ ports: "all" })), on: {} };
    expect(login({ ...all, what: ssh })).toEqual({ can: false, why: "login" });
    expect(login({ what: ssh })).toEqual(login());
    expect(login({ what: { ...ssh, proto: "UDP" }, mesh: rules(user({ ports: "all" })) }).can).toBe(
      true,
    );
  });

  test("needs the account, the terminal's permission and a share that is still there", () => {
    expect(login({ on: { grants: [grant({ expiresAt: day(3) })] } })).toEqual({
      can: true,
      through: [{ source: "直接分享", from: [], end: day(3), idle: false }],
    });
    const no = { can: false, why: "login" } as const;
    expect(login({ mesh: rules(terminal("other")) })).toEqual(no);
    expect(login({ on: { grants: [grant({ revokedAt: day(-1) })] } })).toEqual(no);
    expect(login({ on: { grants: [grant({ expiresAt: day(-1) })] } })).toEqual(no);
    expect(login({ on: { grants: [grant({ deviceKeyId: "k" })] } })).toEqual(no);
    expect(login({ on: { grants: [grant({ sshAccounts: ["lab"] })] } })).toEqual(no);
    expect(login({ mesh: { ...rules(terminal("chen")), renewed: true } })).toEqual({
      can: false,
      why: "closed",
    });
  });

  test("a share of the chain they had before is refused, and so is everyone without one", () => {
    const old = { grants: [grant()], chain: before };
    expect(login({ on: old })).toEqual({ can: false, why: "identity" });
    expect(login({ on: { signers: [signer(before)], chain: before }, admin: true })).toEqual({
      can: false,
      why: "identity",
    });
    // An administrator who never turned signing on has no login either.
    const none = { ...chen, root: undefined };
    expect(login({ on: { admins: ["root"] }, admin: true, person: none })).toEqual({
      can: false,
      why: "chain",
    });
  });

  test("the same-name account: the share's rule says the chain, or it stays unknown", () => {
    const on = { grants: [grant()], chain: null };
    const named = (chain: string) => rules(terminal("chen"), user({ id: "g" }, chain));
    expect(login({ on, mesh: named(root) }).can).toBe(true);
    expect(login({ on, mesh: named(before) })).toEqual({ can: false, why: "identity" });
    expect(login({ on })).toMatchObject({ can: "unknown", why: "chain" });
  });

  test("a lab machine's signer counts only as a current administrator", () => {
    const on = { signers: [signer()] };
    expect(login({ on, admin: true })).toMatchObject({ through: [{ source: "簽署者" }] });
    expect(login({ on, admin: false })).toEqual({ can: false, why: "login" });
    expect(login({ on, admin: null })).toMatchObject({ can: "unknown", why: "admin" });
    // A share of their own still lets them in.
    expect(login({ on: { ...on, grants: [grant()] } })).toMatchObject({
      through: [{ source: "直接分享" }],
    });
  });

  test("administrators log in as the machine's accounts for them; unknown is not a no", () => {
    const on = { admins: ["root"] };
    expect(login({ on, admin: true })).toMatchObject({ through: [{ source: "Portal 管理員" }] });
    expect(login({ on, admin: false })).toEqual({ can: false, why: "login" });
    expect(login({ on, admin: null })).toMatchObject({ can: "unknown", why: "admin" });
  });

  test("the owner also comes from another computer, without the web terminal", () => {
    const on = { id: "pc", kind: "PERSONAL", ownerUserId: "chen-id", signers: [signer()] };
    const own = (ports: MeshGrant["ports"], sshAccounts?: string[]) =>
      rule({ type: "owner-machines" }, { ports, ...(sshAccounts && { sshAccounts }) });
    const open: NetworkSnapshot = {
      ...network,
      grants: [{ to: "pc", selector: "own", ports: "all", ssh: true }],
    };
    expect(login({ on, network: open, mesh: rules(own("all", ["chen"])) })).toEqual({
      can: true,
      through: [{ source: "擁有者的機器", from: ["laptop"], end: null, idle: false }],
    });
    const no = { can: false, why: "login" } as const;
    // Another account, no account, or no other computer.
    expect(login({ on, network: open, mesh: rules(own("all", ["lab"])) })).toEqual(no);
    expect(login({ on, mesh: rules(own("all")) })).toEqual(no);
    const alone = { ...open, nodes: open.nodes.filter((item) => item.id !== "laptop") };
    expect(login({ on, network: alone, mesh: rules(own("all", ["chen"])) })).toEqual(no);
    expect(login({ on, network: open, mesh: null })).toMatchObject({
      can: "unknown",
      why: "accounts",
    });
  });

  test("what the machine itself lacks is a no", () => {
    const at = (sshd: object, more: object = {}) =>
      login({ on: { grants: [grant()], sshd, ...more } as never });
    const sshd = { listening: true, hostKeys: true, accounts: [], loginAccounts: null };
    expect(at(sshd).can).toBe(true);
    expect(at({ ...sshd, loginAccounts: ["lab"] })).toEqual({ can: false, why: "account" });
    expect(at({ ...sshd, listening: false })).toEqual({ can: false, why: "sshd" });
    const on = { admins: ["root"], sshd: { ...sshd, rootLogin: "refused" } };
    expect(login({ on: on as never, admin: true })).toEqual({ can: false, why: "account" });
  });

  test("without the rules, only a certain no is said", () => {
    expect(login({ mesh: null })).toMatchObject({ can: "unknown", why: "accounts" });
    expect(login({ mesh: null, on: {} })).toEqual({ can: false, why: "login" });
  });
});
