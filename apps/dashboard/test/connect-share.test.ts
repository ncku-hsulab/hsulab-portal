import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { parseStrict, type JsonObject } from "../src/lib/connect-jcs";
import * as portal from "../src/api/client";
import * as api from "../src/features/connect/api/client";
import { ConnectError } from "../src/features/connect/api/request";
import type {
  Grant,
  Grantee,
  MachineDetail,
  Reduction,
  Service,
} from "../src/features/connect/api/types";
import {
  accessWords,
  endWords,
  mayHaveLapsed,
  mergeAccess,
  whoName,
  needsForm,
  rowWords,
  type AccessRow,
  type MeshView,
} from "../src/features/connect/machines/access-model";
import {
  chooseOwnerMachines,
  nothingLeft,
  planAccess,
  signAccess,
  type AccessEdit,
  type AccessPlan,
  type AccessSigningIO,
  type Signed,
} from "../src/features/connect/machines/access-sign";
import { notJoined, readMesh } from "../src/features/connect/machines/mesh-read";
import {
  edgeScope,
  newGrant,
  setIngress,
  terminalAccounts,
} from "../src/features/connect/machines/mesh-rules";
import { namesFor } from "../src/features/connect/machines/names";
import { renameEffect } from "../src/features/connect/machines/reconfirm";
import {
  approveEdit,
  finishBoundEdit,
  joinEdit,
  loginEdit,
  myTerminalEdit,
  ownerSshEdit,
  heldBy,
  shareEdit,
  shareOf,
  stopEdit,
  terminalEdit,
  type BoundGrant,
  type Share,
} from "../src/features/connect/machines/share";
import { answerDraft, answerDurations } from "../src/features/connect/machines/share-form";
import { durations } from "../src/features/connect/lib/format";
import { approvedState } from "../src/features/connect/requests/answer";
import { terminalAllowed } from "../src/features/connect/machines/terminal-access";
import {
  revocable,
  rulesLeft,
  stopNeedsSignature,
} from "../src/features/connect/machines/use-sharing";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import * as signer from "../src/features/connect/session/signer";
import { fromBase64Url } from "../src/features/connect/signing/bytes";
import { CeremonyCancelled } from "../src/features/connect/signing/ceremony";
import { signingInput } from "../src/features/connect/signing/document";
import type { MeshGrant, MeshPorts } from "../src/features/connect/signing/mesh";
import * as meshSign from "../src/features/connect/signing/mesh-sign";
import { terminalBlockedReason } from "../src/features/terminal/launch";

const id = "11437d6c-ef3c-4b66-930a-d3f2146200a9";
const owner = "65066148-cddc-4335-9fbc-88b2a6b17e06";
const friend = "5a9e2b41-0c7d-4f3e-8b65-1d2c3e4f5a60";
const other = "9c3d7e10-6b2a-4d8f-a4c1-2e3f4a5b6c70";
const role = "7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928";
const key = "sha256:" + "a".repeat(64);
const friendRoot = "sha256:" + "f".repeat(64);
const newRoot = "sha256:" + "e".repeat(64);
const prevHash = "A".repeat(43);
const envelope = { type: "webauthn" as const, keyId: key } as never;
const tcp = (...ports: number[]) =>
  ports.map((port) => ({ proto: "TCP" as const, from: port, to: port }));
const later = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 19) + "Z";

// ---- a stand-in Connect: both documents, checked the way it checks them ----

type PolicyGrant = {
  id: string;
  grantee: Grantee;
  permissions: string[];
  sshAccounts: string[];
  deviceKey?: string;
  expiresAt?: string;
};
type Policy = {
  services: Omit<Service, "routes">[];
  grants: PolicyGrant[];
  ssh: {
    enabled: boolean;
    portalCert: boolean;
    accountMap: { grantee: Grantee; accounts: string[] }[];
  };
  adminsAllowed: { tunnel: boolean; sshAccounts: string[] };
};
const ownerRule = newGrant({ type: "owner-machines" });
let policy: Policy;
let mesh: MeshGrant[] | null;
let revoked: PolicyGrant[];
/** 停用 SSH 登入 and the like, not signed in yet. */
let reductions: Reduction[];
/** Mesh grant IDs that were signed once and are gone: they never return. */
let retired: Set<string>;
let calls: string[];
let versions: { policy: number; mesh: number };

const who: Grantee = { type: "user", id: friend, chainRootKeyId: friendRoot };
const service = (name: string, port: number, protocol: Service["protocol"] = "HTTP") => ({
  name,
  port,
  protocol,
  publicRoute: false,
});
const grant = (more: Partial<PolicyGrant> = {}): PolicyGrant => ({
  id: crypto.randomUUID(),
  grantee: who,
  permissions: ["VIEW"],
  sshAccounts: [],
  ...more,
});
const rule = (more: Partial<MeshGrant> = {}): MeshGrant => ({
  ...newGrant({ type: "user", id: friend, chainRootKeyId: friendRoot }),
  ...more,
});

const summary = (item: PolicyGrant, stopped = false): Grant =>
  ({
    ...item,
    // As Connect lists it: without the chain the share names.
    grantee: { type: item.grantee.type, id: item.grantee.id },
    expiresAt: item.expiresAt ?? null,
    revokedAt: stopped ? later(-1) : null,
    deviceKeyId: item.deviceKey ?? null,
    deviceLabel: item.deviceKey ? "MacBook Air" : null,
    granteeName: item.grantee.id === friend ? "王小明" : "李老師",
    granteeUsername: item.grantee.id === friend ? "xiaoming" : "li",
    policyVersion: 1,
  }) as unknown as Grant;
const detail = (more: Partial<MachineDetail> = {}): MachineDetail =>
  ({
    id,
    name: "gpu1",
    kind: "PERSONAL",
    mine: true,
    online: true,
    ownerUserId: owner,
    ownerName: "林小華",
    machineKeyId: key,
    policyVersion: versions.policy,
    capabilities: ["view_all", "reduce", "sign"],
    grants: [
      ...policy.grants.map((item) => summary(item)),
      ...revoked.map((g) => summary(g, true)),
    ],
    services: policy.services,
    policy: {
      ssh: { ...policy.ssh, sharedServer: { enabled: false, groups: [] } },
      adminsAllowed: policy.adminsAllowed,
      signers: [{ userId: owner, name: "林小華", username: "lin", chainRootKeyId: key }],
    },
    reductions,
    ...more,
  }) as unknown as MachineDetail;
const policyDocument = () => ({
  type: "hsulab.machine-policy/1",
  machineId: id,
  ownerUserId: owner,
  signers: [{ userId: owner, chainRootKeyId: key }],
  version: versions.policy + 1,
  prevHash,
  // Connect's clock, also when a test moves this computer's.
  issuedAt: new Date().toISOString().slice(0, 19) + "Z",
  ...structuredClone(policy),
  // As Connect's draft: what was stopped without a signature is still named.
  grants: [...policy.grants, ...revoked],
});

async function draftOf(format?: string) {
  const first = format === "mesh" && !mesh;
  if (first && policy.grants.some((g) => g.permissions.includes("SSH") && !g.sshAccounts.length))
    throw new ConnectError("", 409, "mesh_review_required");
  const stopped = new Set(revoked.map((item) => item.id));
  const scope = edgeScope(policyDocument() as never);
  const document =
    format === "mesh"
      ? {
          type: "hsulab.machine-policy/2",
          machine: id,
          version: versions.mesh + 1,
          ...(first ? {} : { prevHash }),
          enrollment: { owner, kind: "PERSONAL", name: "gpu1", keyId: key },
          grants: mesh
            ? mesh.filter((item) => !stopped.has(item.id))
            : [
                ownerRule,
                ...setIngress([], [], "web-terminal", scope.accounts),
                ...policy.grants.map((item) => ({
                  ...newGrant(item.grantee as never),
                  id: item.id,
                  ports: item.permissions.includes("FORWARD")
                    ? tcp(...policy.services.map((s) => s.port))
                    : [],
                  ...(item.expiresAt && { expiresAt: item.expiresAt }),
                })),
              ],
        }
      : policyDocument();
  return {
    machineId: id,
    version: document.version,
    prevHash: first ? "" : prevHash,
    enrollmentChanged: false,
    signerRevoked: false,
    address: null,
    chains: [{ links: [] }],
    ...(await signingInput(document as never)),
  };
}

const io = (cancel: number[] = [], conflict?: "policy" | "mesh"): AccessSigningIO => {
  let prompt = 0;
  let failing = conflict;
  return {
    passkey: () => {
      calls.push("passkey");
      return cancel.includes(++prompt)
        ? Promise.reject(new CeremonyCancelled())
        : Promise.resolve(envelope);
    },
    browser: async () => {
      throw new Error("not in these tests");
    },
    uploadPolicy: async (_id, signed) => {
      if (failing === "policy") {
        failing = undefined;
        throw new ConnectError("", 409, "policy_version_conflict");
      }
      const next = parseStrict(
        new TextDecoder().decode(fromBase64Url(signed.payload)),
      ) as unknown as Policy;
      const stopped = new Set(revoked.map((item) => item.id));
      if (next.grants.some((item) => stopped.has(item.id)))
        throw new ConnectError("", 422, "grant_resurrected");
      if (next.grants.some((item) => item.expiresAt && Date.parse(item.expiresAt) < Date.now()))
        throw new ConnectError("", 422, "grant_expired");
      const kept = new Set(next.grants.map((item) => item.id));
      revoked.push(...policy.grants.filter((item) => !kept.has(item.id)));
      policy = {
        services: next.services,
        grants: next.grants,
        ssh: next.ssh,
        adminsAllowed: next.adminsAllowed,
      };
      versions.policy++;
      calls.push("policy");
      return { version: versions.policy, applied: "machine" as const };
    },
    uploadMesh: async (_id, _version, review) => {
      if (failing === "mesh") {
        failing = undefined;
        throw new ConnectError("", 409, "mesh_head_changed");
      }
      const scope = edgeScope(policyDocument() as never);
      const stopped = new Set(revoked.map((item) => item.id));
      if (review.grants.some((item) => stopped.has(item.id) || retired.has(item.id)))
        throw new ConnectError("", 422, "grant_revoked");
      if (terminalAccounts(review.grants).some((name) => !scope.accounts.includes(name)))
        throw new ConnectError("", 422, "mesh_policy_invalid");
      for (const old of mesh ?? [])
        if (!review.grants.some((item) => item.id === old.id)) retired.add(old.id);
      mesh = structuredClone(review.grants);
      versions.mesh++;
      calls.push("mesh");
    },
  };
};

beforeEach(() => {
  policy = {
    services: [service("jupyter", 8888), service("postgres", 5432, "TCP")],
    grants: [],
    ssh: { enabled: true, portalCert: true, accountMap: [] },
    adminsAllowed: { tunnel: false, sshAccounts: [] },
  };
  mesh = [ownerRule];
  revoked = [];
  reductions = [];
  retired = new Set();
  calls = [];
  versions = { policy: 4, mesh: 1 };
  spyOn(api, "getMachine").mockImplementation(async () => detail());
  spyOn(api, "getPolicyDraft").mockImplementation((_id, format) => draftOf(format) as never);
  spyOn(api, "listDeviceKeys").mockResolvedValue([]);
  spyOn(portal, "getPasskeys").mockResolvedValue([]);
  spyOn(meshSign, "meshSigners").mockResolvedValue({ passkeys: [], chains: [{}], userId: owner });
  spyOn(signer, "usableSession").mockResolvedValue(null);
});
afterEach(() => mock.restore());

const plan = (edit: AccessEdit) => planAccess(detail(), edit, namesFor);
/** Presses the button until everything is in, as the sheet does; returns every plan shown. */
async function sign(edit: AccessEdit, steps = io()): Promise<AccessPlan[]> {
  const shown: AccessPlan[] = [];
  for (let round = 0; round < 4; round++) {
    const next = await plan(edit);
    if (nothingLeft(next)) return shown;
    shown.push(next);
    const signed: Signed = {};
    let step: string;
    do step = await signAccess(next, signed, steps);
    while (step === "more");
  }
  throw new Error("never finished");
}
const share = (more: Partial<Share> = {}): Share => ({
  who,
  name: "王小明",
  every: false,
  services: [],
  extra: [],
  accounts: [],
  expiresAt: later(7),
  ...more,
});
const rows = (view: MeshView = mesh ?? "none") => mergeAccess(detail(), view);
const mine = () => rows().find((row) => row.who.id === friend)!;
const theirRule = () => mesh!.find((item) => "id" in item.grantee && item.grantee.id === friend);
const lines = (next: AccessPlan) => {
  const review = next.policy!.prepared.review;
  return [
    review.sentence.map((phrase) => phrase.text).join(""),
    ...review.rows.map((row) => `${row.label}：${row.value}`),
    ...review.also,
  ].join("\n");
};

describe("one row per person, whichever document gives it", () => {
  const row = (view: MeshView) => mergeAccess(detail(), view)[0];

  test("the machine policy alone", () => {
    policy.grants = [grant({ permissions: ["VIEW", "FORWARD"] })];
    const only = row([])!;
    expect(only).toMatchObject({ key: `user/${friend}`, name: "王小明", every: true });
    // Nothing is open for them, so it does not claim to work.
    expect(only.missing).toEqual(["ports"]);
    expect(row("none")!.missing).toEqual(["join"]);
    // Someone who may not read the rules is told nothing about them.
    expect(row("unknown")!.missing).toEqual([]);
  });

  test("the Mesh policy alone: services by name, the rest as ports", () => {
    const only = row([rule({ ports: tcp(8888, 9000) })])!;
    expect(accessWords(only)).toBe("jupyter、TCP 9000");
    // It works, and 分享給我 lists the machine from the network: nothing is unfinished.
    expect(only.missing).toEqual([]);
    expect(only.grants).toEqual([]);
    const all = row([rule({ ports: "all" })])!;
    expect(all.extra).toBe("all");
    expect(accessWords(all)).toBe("全部連接埠");
  });

  test("two roles the rules name by ID alone are told apart by their names", () => {
    const ids = ["d3a8f196-0000-4000-8000-000000000001", "4139b21c-0000-4000-8000-000000000002"];
    const roles = ids.map((id) => rule({ grantee: { type: "role", id }, ports: tcp(445) }));
    const names = new Map([
      [`role/${ids[0]}`, "Member"],
      [`role/${ids[1]}`, "Administrator"],
    ]);
    const merged = mergeAccess(detail(), roles, names);
    expect(merged.map(whoName)).toEqual(["角色 Member", "角色 Administrator"]);
    expect(merged.every((item) => item.missing.length === 0)).toBe(true);
    // Still told apart before the names arrive.
    expect(mergeAccess(detail(), roles).map(whoName)).toEqual(["角色 d3a8f196", "角色 4139b21c"]);
  });

  test("both, under one ID or two, are one row with every right", () => {
    const login = grant({ permissions: ["VIEW", "SSH"], sshAccounts: ["alice"] });
    policy.grants = [login];
    const terminal = setIngress([], [], "web-terminal", ["alice"])[0]!;
    const same = rule({ id: login.id, ports: tcp(8888, 22), sshAccounts: ["alice"] });
    for (const mesh of [
      [same, terminal],
      [{ ...same, id: crypto.randomUUID() }, terminal],
    ]) {
      const merged = mergeAccess(detail(), mesh);
      expect(merged).toHaveLength(1);
      expect(accessWords(merged[0]!)).toBe("jupyter、SSH（alice）");
      expect(merged[0]!.missing).toEqual([]);
    }
  });

  test("different ends: the earliest is said, and that there are more", () => {
    policy.grants = [grant({ expiresAt: later(2) })];
    const merged = row([rule({ expiresAt: later(6) })])!;
    expect(merged.ends).toHaveLength(2);
    expect(endWords(merged.ends)).toBe("最早的剩 2 天");
    expect(endWords(row([rule({ expiresAt: policy.grants[0]!.expiresAt })])!.ends)).toBe("剩 2 天");
    expect(endWords([null])).toBe("不限期");
  });

  test("ended and stopped shares are no row, also when the signed rules still name them", () => {
    const stopped = grant();
    revoked = [stopped];
    policy.grants = [grant({ expiresAt: later(-1) })];
    expect(row([rule({ id: stopped.id, ports: tcp(8888) })])).toBeUndefined();
    expect(row([rule({ expiresAt: later(-1) })])).toBeUndefined();
  });

  test("a person who started a new chain has to be shared with again", () => {
    policy.grants = [grant()];
    const next = row([
      rule(),
      rule({ grantee: { type: "user", id: friend, chainRootKeyId: newRoot }, ports: tcp(8888) }),
    ])!;
    expect(next.missing).toEqual(["identity"]);
    expect(needsForm(next)).toBe(true);
  });

  test("what a request gave one computer is shown apart, and is not part of the share", () => {
    policy.grants = [
      grant({ permissions: ["VIEW", "SSH"], sshAccounts: ["alice"], deviceKey: key }),
    ];
    const bound = row([])!;
    expect(bound.bound).toHaveLength(1);
    expect(bound).toMatchObject({ grants: [], accounts: [], ssh: false, missing: [] });
    expect(rowWords(bound)).toBe("SSH · alice（只限 MacBook Air）");
    // Beside a share it is still said, with its own end: 停止分享 ends both.
    policy.grants[0]!.expiresAt = later(1);
    expect(rowWords(row([rule({ ports: tcp(8888) })])!)).toMatch(
      /^jupyter、SSH · alice（只限 MacBook Air，剩 .+）$/,
    );
  });

  test("a role is one row and never has SSH; groups and entrances are not people", () => {
    policy.grants = [
      grant({
        grantee: { type: "role", id: role },
        permissions: ["VIEW", "SSH"],
        sshAccounts: ["lab"],
      }),
    ];
    const merged = mergeAccess(detail(), [
      ownerRule,
      newGrant({ type: "group", id }),
      ...setIngress([], [], "web-terminal", ["lab"]),
      { ...newGrant({ type: "role", id: role }), ports: tcp(8888) },
    ]);
    expect(merged.map((item) => item.key)).toEqual([`role/${role}`]);
    expect(merged[0]).toMatchObject({ ssh: false, accounts: [], services: ["jupyter"] });
  });

  test("a removed service stays visible as its open port, and a new one is not silently included", () => {
    policy.grants = [grant({ permissions: ["VIEW", "FORWARD"] })];
    const open = [rule({ ports: tcp(8888, 5432) })];
    expect(row(open)!.missing).toEqual([]);
    policy.services.push(service("tensorboard", 6006));
    expect(row(open)!.missing).toEqual(["ports"]);
    policy.services = [service("jupyter", 8888)];
    expect(accessWords(row(open)!)).toBe("所有服務、PostgreSQL");
  });

  test("SSH off, and a login the terminal does not take", () => {
    policy.grants = [grant({ permissions: ["VIEW", "SSH"], sshAccounts: ["alice"] })];
    expect(row([])!.missing).toEqual(["terminal"]);
    policy.ssh.portalCert = false;
    expect(row([])!.missing).toContain("cert-off");
    policy.ssh.enabled = false;
    expect(row([])!.missing).toContain("ssh-off");
    policy.grants[0]!.sshAccounts = [];
    expect(row([])!.missing).toContain("account");
  });

  test("only an old share without an end may have lapsed", () => {
    const old = [rule({ startsAt: later(-31) })];
    expect(mayHaveLapsed({ ends: [null], mesh: old })).toBe(true);
    expect(mayHaveLapsed({ ends: [later(3)], mesh: old })).toBe(false);
    expect(mayHaveLapsed({ ends: [null], mesh: [rule()] })).toBe(false);
    // A role's rule may have no idle end: it never stops by itself.
    const { idleExpiry: _, ...forRole } = old[0]!;
    expect(mayHaveLapsed({ ends: [null], mesh: [forRole] })).toBe(false);
  });
});

describe("sharing", () => {
  test("one service opens exactly its port, with one ID and one end in both documents", async () => {
    const [first, ...rest] = await sign(shareEdit(share({ services: ["jupyter"] })));
    expect(rest).toEqual([]);
    expect(calls).toEqual(["passkey", "passkey", "policy", "mesh"]);
    const [stored] = policy.grants;
    expect(stored).toMatchObject({ permissions: ["VIEW"], sshAccounts: [] });
    expect(theirRule()).toMatchObject({
      id: stored!.id,
      ports: tcp(8888),
      expiresAt: stored!.expiresAt,
      idleExpiry: 30,
    });
    // Every rule that was there is still in the version, and in the review.
    expect(first!.mesh!.prepared.grants).toContainEqual(ownerRule);
    expect(lines(first!)).toContain("王小明");
    expect(mine()).toMatchObject({ services: ["jupyter"], every: false, missing: [] });
  });

  test("the choices, as each document writes them", async () => {
    const written = async (more: Partial<Share>) => {
      mesh = [ownerRule];
      policy.grants = [];
      await sign(shareEdit(share(more)));
      return [policy.grants[0]!.permissions, theirRule()!.ports] as [string[], MeshPorts];
    };
    expect(await written({ every: true })).toEqual([["VIEW", "FORWARD"], tcp(8888, 5432)]);
    expect(await written({ extra: tcp(9000) })).toEqual([["VIEW"], tcp(9000)]);
    expect(await written({ extra: "all" })).toEqual([["VIEW"], "all"]);
    // 只看狀態
    expect(await written({})).toEqual([["VIEW"], []]);
    expect(mine().missing).toEqual([]);
  });

  test("a new service is declared and shared in one signing, and the review says both", async () => {
    const smb = { name: "smb", protocol: "TCP" as const, port: 445 };
    const [first, ...rest] = await sign(shareEdit(share({ declare: [smb] })));
    expect(rest).toEqual([]);
    expect(calls).toEqual(["passkey", "passkey", "policy", "mesh"]);
    // The machine policy as it was signed: the service and the grant, no public URL.
    const document = first!.policy!.prepared.input.document as unknown as Policy;
    expect(document.services.at(-1)).toEqual({ ...smb, publicRoute: false });
    expect(document.services).toHaveLength(3);
    expect(document.grants).toMatchObject([{ grantee: who, permissions: ["VIEW"] }]);
    // The Mesh rule opens its port and nothing else, under the grant's ID and end.
    expect(theirRule()).toMatchObject({
      id: document.grants[0]!.id,
      ports: tcp(445),
      expiresAt: document.grants[0]!.expiresAt,
    });
    expect(lines(first!)).toContain("王小明");
    expect(lines(first!)).toContain("在 gpu1 新增服務 smb（TCP 445）");
    expect(mine()).toMatchObject({ services: ["smb"], extra: [], missing: [] });
    // Editing and stopping the share leave the service on the machine.
    await sign(shareEdit({ ...shareOf(mine()), services: ["jupyter"] }));
    expect(theirRule()!.ports).toEqual(tcp(8888));
    await sign(stopEdit(`user/${friend}`, "王小明"));
    expect(policy.services.map((item) => item.name)).toEqual(["jupyter", "postgres", "smb"]);
  });

  test("a new service next to 所有服務 opens with them, also when only half was signed", async () => {
    const edit = shareEdit(
      share({ every: true, declare: [{ name: "rtmp", protocol: "TCP", port: 1935 }] }),
    );
    const steps = io([], "mesh");
    const both = await plan(edit);
    const signed: Signed = {};
    await signAccess(both, signed, steps);
    await expect(signAccess(both, signed, steps)).rejects.toMatchObject({ httpStatus: 409 });
    // The service is in: only the connection is left, and it is not declared twice.
    const left = await plan(edit);
    expect(left.policy).toBeNull();
    await sign(edit, steps);
    expect(theirRule()!.ports).toEqual(tcp(8888, 5432, 1935));
    expect(policy.services.filter((item) => item.name === "rtmp")).toHaveLength(1);
    expect(mine().missing).toEqual([]);
  });

  test("a name someone else took meanwhile stops the signing; the same port is simply shared", async () => {
    const edit = () => shareEdit(share({ declare: [{ name: "smb", protocol: "TCP", port: 445 }] }));
    policy.services.push(service("smb", 4450, "TCP"));
    await expect(plan(edit())).rejects.toMatchObject({ code: "service_exists" });
    policy.services = [service("files", 445, "TCP")];
    await sign(edit());
    expect(policy.services.map((item) => item.name)).toEqual(["files"]);
    expect(mine()).toMatchObject({ services: ["files"], missing: [] });
  });

  test("SSH maps the account, opens port 22 and lets the terminal use it", async () => {
    await sign(shareEdit(share({ accounts: ["alice"], expiresAt: null })));
    expect(policy.grants[0]).toMatchObject({
      permissions: ["VIEW", "SSH"],
      sshAccounts: ["alice"],
    });
    expect(policy.grants[0]).not.toHaveProperty("expiresAt");
    expect(policy.ssh.accountMap).toEqual([{ grantee: who, accounts: ["alice"] }]);
    expect(theirRule()).toMatchObject({ ports: tcp(22), sshAccounts: ["alice"] });
    expect(terminalAccounts(mesh!)).toEqual(["alice"]);
    expect(accessWords(mine())).toBe("SSH（alice）");
    expect(mine().missing).toEqual([]);
  });

  test("a role never gets SSH, and pins no chain", async () => {
    await sign(shareEdit(share({ who: { type: "role", id: role }, services: ["jupyter"] })));
    expect(policy.grants[0]!.grantee).toEqual({ type: "role", id: role });
    expect(rows()[0]).toMatchObject({ key: `role/${role}`, missing: [] });
  });

  test("changing only the services signs only the Mesh policy; the end changes both", async () => {
    const end = later(7);
    await sign(shareEdit(share({ services: ["jupyter"], expiresAt: end })));
    const { id: before } = policy.grants[0]!;
    const { startsAt } = theirRule()!;
    const [ports] = await sign(
      shareEdit(share({ services: ["jupyter", "postgres"], expiresAt: end })),
    );
    expect(ports!.policy).toBeNull();
    expect(theirRule()).toMatchObject({ id: before, startsAt, ports: tcp(8888, 5432) });
    const [both] = await sign(shareEdit(share({ services: ["jupyter"], expiresAt: later(1) })));
    expect([both!.policy !== null, both!.mesh !== null]).toEqual([true, true]);
    expect(theirRule()!.expiresAt).toBe(policy.grants[0]!.expiresAt);
    // Narrowed to nothing, the rule stays: a removed ID could not come back.
    await sign(shareEdit({ ...shareOf(mine()), services: [] }));
    expect(theirRule()).toMatchObject({ id: before, ports: [] });
  });

  test("saving a share as it is asks for nothing", async () => {
    await sign(shareEdit(share({ services: ["jupyter"], accounts: ["alice"] })));
    expect(nothingLeft(await plan(shareEdit(shareOf(mine()))))).toBe(true);
  });

  test("two shares of one person become one, without calling it a stop", async () => {
    policy.grants = [
      grant({ permissions: ["VIEW", "FORWARD"] }),
      grant({ permissions: ["VIEW", "SSH"], sshAccounts: ["alice"], expiresAt: later(3) }),
    ];
    const [kept, folded] = policy.grants;
    mesh = [ownerRule, rule({ id: folded!.id, ports: tcp(22), sshAccounts: ["alice"] }), rule()];
    const [first] = await sign(shareEdit(shareOf(mine())));
    expect(lines(first!)).toContain("原本的另一筆分享會併入這一筆");
    expect(lines(first!)).not.toContain("停止與");
    expect(policy.grants.map((item) => item.id)).toEqual([kept!.id]);
    expect(mesh!.filter((item) => item.grantee.type === "user").map((item) => item.id)).toEqual([
      kept!.id,
    ]);
    // Together they last no longer than the shorter one did.
    expect(policy.grants[0]!.expiresAt).toBe(folded!.expiresAt);
  });

  test("what one computer was given on request is left alone", async () => {
    const bound = grant({
      permissions: ["VIEW", "SSH"],
      sshAccounts: ["alice"],
      deviceKey: key,
      expiresAt: later(1),
    });
    policy.grants = [bound];
    await sign(shareEdit(share({ services: ["jupyter"] })));
    expect(policy.grants).toHaveLength(2);
    expect(policy.grants).toContainEqual(bound);
  });

  test("a changed account leaves the map and the terminal; a signer's own mapping stays", async () => {
    policy.ssh.accountMap = [
      { grantee: { type: "user", id: owner, chainRootKeyId: key }, accounts: ["lin"] },
    ];
    await sign(shareEdit(share({ accounts: ["alice"] })));
    const [next] = await sign(shareEdit({ ...shareOf(mine()), accounts: ["bob"] }));
    expect(policy.ssh.accountMap.map((entry) => entry.accounts)).toEqual([["lin"], ["bob"]]);
    expect(terminalAccounts(mesh!)).toEqual(["bob"]);
    expect(theirRule()!.sshAccounts).toEqual(["bob"]);
    // The review says the whole share as it will be, not that something changed.
    expect(lines(next!)).toContain("改為讓 王小明 在 gpu1 上用 SSH 登入 bob 帳號");
    expect(lines(next!)).toContain("本機帳號：bob");
  });
});

describe("both signatures", () => {
  test("a cancelled second one leaves nothing half shared", async () => {
    const both = await plan(shareEdit(share({ services: ["jupyter"] })));
    const signed: Signed = {};
    const steps = io([2]);
    expect(await signAccess(both, signed, steps)).toBe("more");
    await expect(signAccess(both, signed, steps)).rejects.toBeInstanceOf(CeremonyCancelled);
    expect(calls).toEqual(["passkey", "passkey"]);
    expect(rows()).toEqual([]);
    expect(await signAccess(both, signed, steps)).toBe("done");
    expect(mine().missing).toEqual([]);
  });

  test("a conflict on either one: planned again, only what is left, under the same ID", async () => {
    for (const at of ["policy", "mesh"] as const) {
      policy.grants = [];
      mesh = [ownerRule];
      const edit = shareEdit(share({ accounts: ["alice"] }));
      const both = await plan(edit);
      const signed: Signed = {};
      const steps = io([], at);
      await signAccess(both, signed, steps);
      await expect(signAccess(both, signed, steps)).rejects.toMatchObject({ httpStatus: 409 });
      if (at === "mesh") expect(mine().missing).toContain("terminal");
      const [rest] = await sign(edit, steps);
      expect(rest!.policy === null).toBe(at === "mesh");
      expect(theirRule()!.id).toBe(policy.grants[0]!.id);
      expect(mine().missing).toEqual([]);
    }
  });

  test("left halfway, 完成 signs only the rest", async () => {
    policy.grants = [grant({ permissions: ["VIEW", "SSH"], sshAccounts: ["alice"] })];
    policy.ssh.accountMap = [{ grantee: who, accounts: ["alice"] }];
    const [rest] = await sign(shareEdit(shareOf(mine()), { turnOn: true }));
    expect(rest!.policy).toBeNull();
    expect(mine().missing).toEqual([]);
  });

  test("signing works after a stop and after an end, and says what it clears", async () => {
    revoked = [grant({ grantee: { type: "user", id: other, chainRootKeyId: newRoot } })];
    policy.grants = [grant({ expiresAt: later(-1) })];
    const [first] = await sign(shareEdit(share({ services: ["jupyter"] })));
    expect(lines(first!)).toContain("清除已結束的分享（王小明、李老師）");
    expect(policy.grants).toHaveLength(1);
    expect(mine().missing).toEqual([]);
  });

  test("a stop Connect no longer lists stays a stop", async () => {
    const old = grant({ permissions: ["VIEW", "FORWARD"] });
    const listed = detail();
    policy.grants = [old];
    spyOn(api, "getMachine").mockResolvedValue(listed);
    const next = await plan(
      shareEdit(share({ who: { type: "role", id: role }, services: ["jupyter"] })),
    );
    expect(JSON.stringify(next.policy!.prepared.input.document)).not.toContain(old.id);
    expect(lines(next)).toContain("清除已結束的分享");
  });

  test("a share moved to someone's new signing chain says so", async () => {
    await sign(shareEdit(share({ services: ["jupyter"] })));
    const moved = await plan(
      shareEdit({ ...shareOf(mine()), who: { ...who, chainRootKeyId: newRoot } }),
    );
    expect(lines(moved)).toContain("簽署身分：對方重新開啟過，改用新的");
  });

  test("an ID that was removed once is replaced in both documents", async () => {
    const old = grant();
    policy.grants = [old];
    retired.add(old.id);
    const asked = share({ services: ["jupyter"] });
    await expect(sign(shareEdit(asked))).rejects.toMatchObject({ code: "grant_revoked" });
    await sign(shareEdit(asked, { renew: true }));
    expect(policy.grants).toHaveLength(1);
    expect(policy.grants[0]!.id).not.toBe(old.id);
    expect(theirRule()!.id).toBe(policy.grants[0]!.id);
  });
});

describe("an approved request, for one computer", () => {
  const computer = `sha256:${"b".repeat(64)}`;
  const names = { person: "王小明", computer: "wang-laptop" };
  const asked = (more: Partial<BoundGrant> = {}): BoundGrant => ({
    id: crypto.randomUUID(),
    grantee: who,
    permissions: ["VIEW", "FORWARD"],
    sshAccounts: [],
    deviceKey: computer,
    expiresAt: later(1),
    ...more,
  });
  const ruleOf = (id: string) => mesh!.find((item) => item.id === id);
  const state = async (request: object) => {
    const machine = detail();
    const row = mergeAccess(machine, mesh ?? "none").find((item) => item.who.id === friend);
    return approvedState(
      {
        permissions: ["VIEW", "FORWARD"],
        sshAccounts: [],
        durationSec: 86_400,
        createdAt: later(0),
        grantId: null,
        grantEndsAt: null,
        ...request,
      },
      machine,
      await readMesh(machine),
      row,
    );
  };

  test("opens its services in both documents: one ID, one end, one computer", async () => {
    const given = asked();
    const [first, ...rest] = await sign(approveEdit(given, names));
    expect(rest).toEqual([]);
    expect(calls).toEqual(["passkey", "passkey", "policy", "mesh"]);
    expect(policy.grants).toEqual([given]);
    expect(ruleOf(given.id)).toMatchObject({
      grantee: who,
      ports: tcp(8888, 5432),
      deviceKey: computer,
      expiresAt: given.expiresAt,
      idleExpiry: 30,
    });
    expect(ruleOf(given.id)).not.toHaveProperty("sshAccounts");
    expect(mesh).toContainEqual(ownerRule);
    // Both parts name the computer before anything is signed.
    expect(lines(first!)).toContain("限定裝置：wang-laptop");
    expect(first!.names.get(`device/${computer}`)).toBe("wang-laptop");
    expect(await state({ grantId: given.id })).toBe("done");
  });

  test("a cancelled second signature approves nothing", async () => {
    const both = await plan(approveEdit(asked(), names));
    const signed: Signed = {};
    const steps = io([2]);
    expect(await signAccess(both, signed, steps)).toBe("more");
    await expect(signAccess(both, signed, steps)).rejects.toBeInstanceOf(CeremonyCancelled);
    expect(calls).toEqual(["passkey", "passkey"]);
    expect(policy.grants).toEqual([]);
  });

  test("approved without its ports is not done, and only the ports are signed after", async () => {
    const given = asked();
    const edit = approveEdit(given, names);
    const both = await plan(edit);
    const signed: Signed = {};
    const steps = io([], "mesh");
    await signAccess(both, signed, steps);
    await expect(signAccess(both, signed, steps)).rejects.toMatchObject({ httpStatus: 409 });
    expect(await state({ grantId: given.id })).toBe("rest");
    const row = mergeAccess(detail(), mesh!)[0]!;
    expect(row.missing).toEqual(["bound"]);
    // The same sheet, or from 分享 or the request's page later.
    for (const again of [edit, finishBoundEdit([given.id])]) {
      const left = await plan(again);
      expect(left.policy).toBeNull();
      expect(left.mesh!.grants.at(-1)).toMatchObject({ id: given.id, deviceKey: computer });
    }
    await sign(finishBoundEdit([given.id]));
    expect(await state({ grantId: given.id })).toBe("done");
    expect(mergeAccess(detail(), mesh!)[0]!.missing).toEqual([]);
    expect(nothingLeft(await plan(edit))).toBe(true);
  });

  test("the machine's first rules: it joins, and the approval is one of them", async () => {
    mesh = null;
    versions.mesh = 0;
    const given = asked();
    policy.grants = [given];
    expect(await state({ grantId: given.id })).toBe("rest");
    policy.grants = [];
    const [first] = await sign(approveEdit(given, names));
    expect(first!.mesh!.policy.version).toBe(1);
    expect(ruleOf(given.id)).toMatchObject({ deviceKey: computer, ports: tcp(8888, 5432) });
  });

  test("extending a share of chosen ports extends the ports too", async () => {
    await sign(shareEdit(share({ services: ["jupyter"], extra: tcp(9000), expiresAt: later(1) })));
    const before = structuredClone(theirRule());
    const longer = asked({ permissions: ["VIEW"], expiresAt: later(7) });
    await sign(approveEdit(longer, names));
    expect(ruleOf(longer.id)).toMatchObject({
      ports: tcp(8888, 9000),
      deviceKey: computer,
      expiresAt: longer.expiresAt,
    });
    // The share itself keeps its own end, for the other computers.
    expect(theirRule()).toEqual(before);
  });

  test("something new brings no port that was not asked for", async () => {
    await sign(shareEdit(share({ extra: tcp(9000) })));
    const given = asked();
    await sign(approveEdit(given, names));
    expect(ruleOf(given.id)!.ports).toEqual(tcp(8888, 5432));
  });

  test("what another computer was given does not make this one's request an extension", async () => {
    await sign(shareEdit(share({ extra: tcp(9000), expiresAt: later(1) })));
    await sign(approveEdit(asked({ deviceKey: `sha256:${"c".repeat(64)}` }), names));
    const given = asked({ expiresAt: later(7) });
    await sign(approveEdit(given, names));
    expect(ruleOf(given.id)!.ports).toEqual(tcp(8888, 5432));
    // Asked again for the same computer, its own ports come along.
    const again = asked({ permissions: ["VIEW"], expiresAt: later(9) });
    await sign(approveEdit(again, names));
    expect(ruleOf(again.id)!.ports).toEqual(tcp(9000, 8888, 5432));
  });

  test("the end is counted on Connect's clock, once, and is the same in both documents", async () => {
    const real = Date.now();
    const ahead = spyOn(Date, "now").mockReturnValue(real + 3_600_000);
    const { expiresAt: _, ...given } = asked();
    const edit = approveEdit(given, names, 14_400);
    const first = await plan(edit);
    ahead.mockRestore();
    // Connect refuses an end later than its own now plus what was asked for.
    const end = first.mesh!.grants.at(-1)!.expiresAt!;
    expect(Date.parse(end)).toBeLessThanOrEqual(Date.now() + 14_400_000);
    expect(JSON.stringify(first.policy!.prepared.input.document)).toContain(end);
    const next = await plan(edit);
    expect(next.mesh!.grants.at(-1)!.expiresAt).toBe(end);
  });

  test("an old share that keeps the first rules from being proposed leaves it unfinished", () => {
    policy.grants = [asked()];
    const machine = detail();
    const request = {
      permissions: ["VIEW", "FORWARD"] as never,
      sshAccounts: [],
      durationSec: 86_400,
      createdAt: later(0),
      grantId: policy.grants[0]!.id,
      grantEndsAt: null,
    };
    expect(approvedState(request, machine, notJoined, undefined)).toBe("rest");
    expect(approvedState(request, machine, null, undefined)).toBe("unknown");
  });

  test("a machine without services has nothing to open, and says so", async () => {
    policy.services = [];
    const given = asked();
    const [only] = await sign(approveEdit(given, names));
    expect(only!.mesh).toBeNull();
    expect(await state({ grantId: given.id })).toBe("empty");
  });

  test("SSH is a share's to give: an approval for one computer never counts as a login", async () => {
    const login = asked({ permissions: ["VIEW", "SSH"], sshAccounts: ["alice"] });
    policy.grants = [login];
    const request = { permissions: ["VIEW", "SSH"], sshAccounts: ["alice"], grantId: login.id };
    expect(await state(request)).toBe("share");
    await sign(shareEdit(share({ accounts: ["alice"], expiresAt: later(2) })));
    expect(await state(request)).toBe("done");
    // The signer may give less than was asked for: approved, it is answered.
    expect(await state({ ...request, durationSec: 604_800 })).toBe("done");
  });

  test("an end, a stop and a grant Connect does not list are each told apart", async () => {
    const given = asked();
    expect(await state({ grantId: given.id })).toBe("unknown");
    expect(await state({ grantId: given.id, grantEndsAt: later(-1) })).toBe("ended");
    revoked = [given];
    expect(await state({ grantId: given.id })).toBe("ended");
  });
});

test("answering with a share adds what is asked, and never decides between two ends", () => {
  const draft = {
    services: ["jupyter"],
    every: false,
    ssh: false,
    accounts: [] as string[],
    more: "none" as const,
    ports: { TCP: "", UDP: "" },
    end: later(3) as string | null,
    duration: "keep" as const,
  };
  const ask = { who, name: "王小明", forward: false, ssh: true, accounts: ["alice"] };
  const day = 86_400;
  expect(answerDraft(draft, { ...ask, durationSec: 7 * day }, true)).toMatchObject({
    services: ["jupyter"],
    ssh: true,
    accounts: ["alice"],
    // Jupyter for three days would last seven: nobody asked for that.
    duration: "ask",
  });
  // SSH for a day, on a share that lasts three (or for ever): the person who shares chooses.
  expect(answerDraft(draft, { ...ask, durationSec: day }, true).duration).toBe("ask");
  expect(answerDraft({ ...draft, end: null }, { ...ask, durationSec: day }, true).duration).toBe(
    "ask",
  );
  // Both for ever: there is only one end.
  expect(answerDraft({ ...draft, end: null }, { ...ask, durationSec: null }, true).duration).toBe(
    "keep",
  );
  // Nothing new in it: the share stays as it is, or lasts as long as asked.
  const held = { ...draft, ssh: true, accounts: ["alice"] };
  expect(answerDraft(held, { ...ask, durationSec: 7 * day }, true).duration).toBe("604800");
  expect(answerDraft(held, { ...ask, durationSec: day }, true).duration).toBe("keep");
  // Someone new gets only what they asked for.
  expect(answerDraft(draft, { ...ask, durationSec: 3600 }, false)).toMatchObject({
    services: [],
    duration: "3600",
  });
  // A time the form does not offer (from the API) is never rounded up.
  expect(answerDraft(draft, { ...ask, durationSec: 7200 }, false).duration).toBe("3600");
  expect(answerDraft(draft, { ...ask, durationSec: 600 }, false).duration).toBe("asked");
});

test("an answer never offers more time than was asked for or the share already has", () => {
  const ask = { who, name: "王小明", forward: false, ssh: true, accounts: ["alice"] };
  const values = (durationSec: number | null, end: string | null | undefined) =>
    answerDurations({ ...ask, durationSec }, end).map((option) => option.value);
  const all = durations.map((option) => option.value);
  expect(values(3600, undefined)).toEqual(["3600"]);
  expect(values(600, undefined)).toEqual(["asked"]);
  expect(values(null, undefined)).toEqual(all);
  expect(values(3600, null)).toEqual(all);
  expect(values(3600, later(2))).toContain("86400");
  expect(values(3600, later(2))).not.toContain("604800");
});

test("a share that lasts a time ends on Connect's clock, the same in both documents", async () => {
  const ahead = spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
  const edit = shareEdit(share({ accounts: ["alice"], expiresAt: null, lasts: 14_400 }));
  const first = await plan(edit);
  ahead.mockRestore();
  const end = first.mesh!.grants.find((item) => item.grantee.id === who.id)!.expiresAt!;
  expect(Date.parse(end)).toBeLessThanOrEqual(Date.now() + 14_400_000);
  expect(JSON.stringify(first.policy!.prepared.input.document)).toContain(end);
});

describe("a new name", () => {
  const at = (address: string | null): NetworkSnapshot => ({
    nodes: [
      { id, name: "gpu1", kind: "PERSONAL", owner: "lin", address, online: true, canOpen: true },
    ],
    selectors: [],
    grants: [],
  });
  const guest = { capabilities: ["view_all", "reduce"] as MachineDetail["capabilities"] };

  test("stops the connections of a machine in the Mesh, until its signer confirms", async () => {
    expect(renameEffect(detail(), await readMesh(detail()), null)).toBe("sign");
    // The rules are not read yet, or are not this person's to read: the address says it.
    expect(renameEffect(detail(), null, at("10.77.1.5"))).toBe("sign");
    expect(renameEffect(detail(guest), null, at("10.77.1.5"))).toBe("wait");
  });

  test("is only a name for a machine that never joined", async () => {
    mesh = null;
    versions.mesh = 0;
    expect(renameEffect(detail(), await readMesh(detail()), at(null))).toBe("none");
    expect(renameEffect(detail(guest), null, at(null))).toBe("none");
  });

  test("the same rules are signed again for it, and nothing else", async () => {
    policy.grants = [];
    const draft = await draftOf("mesh");
    spyOn(api, "getPolicyDraft").mockImplementation((async (_id: string, format?: string) =>
      format === "mesh" ? { ...draft, enrollmentChanged: true } : draftOf()) as never);
    const next = await plan(joinEdit);
    expect(next).toMatchObject({ policy: null, renewed: true });
    expect(next.mesh!.prepared.grants).toEqual([ownerRule]);
  });
});

test("rules whose signer was revoked are signed again as they are", async () => {
  policy.grants = [];
  const draft = await draftOf("mesh");
  spyOn(api, "getPolicyDraft").mockImplementation((async (_id: string, format?: string) =>
    format === "mesh" ? { ...draft, signerRevoked: true } : draftOf()) as never);
  expect(await readMesh(detail())).toMatchObject({
    joined: true,
    renewed: true,
    signerRevoked: true,
  });
  const next = await plan(joinEdit);
  expect(next).toMatchObject({ policy: null, renewed: true, signerRevoked: true });
  expect(next.mesh!.prepared.grants).toEqual([ownerRule]);
});

describe("the machine's first Mesh version", () => {
  beforeEach(() => {
    mesh = null;
    versions.mesh = 0;
  });

  test("reviewing the first Mesh rule retains the proposed owner login across toggles", async () => {
    const first = await plan(ownerSshEdit("lin"));
    const again = await chooseOwnerMachines(await chooseOwnerMachines(first, false), true);
    expect(again.mesh!.prepared.grants).toEqual(first.mesh!.prepared.grants);
    expect(again.mesh!.prepared.grants[0]!.sshAccounts).toContain("lin");
  });
  test("lists every connection it opens, older shares included", async () => {
    policy.grants = [
      grant({
        grantee: { type: "user", id: other, chainRootKeyId: newRoot },
        permissions: ["VIEW", "FORWARD"],
      }),
    ];
    const first = await plan(shareEdit(share({ services: ["jupyter"] })));
    expect(first.mesh!.prepared.grants).toHaveLength(3);
    expect(first.mesh!.prepared.grants[0]).toEqual(ownerRule);
    const alone = await chooseOwnerMachines(first, false);
    expect(alone.mesh!.prepared.grants.map((item) => item.grantee.type)).toEqual(["user", "user"]);
    expect(first.names.get(`user/${other}`)).toBe("李老師");
  });

  test("an old SSH share without an account blocks it until that person's account is chosen", async () => {
    policy.grants = [grant({ permissions: ["VIEW", "SSH"] })];
    expect(mine().missing).toEqual(["account", "join"]);
    expect(needsForm(mine())).toBe(true);
    const shown = await sign(shareEdit({ ...shareOf(mine()), accounts: ["alice"] }));
    // The Mesh policy can be proposed only once the account is in, so it is reviewed after it.
    expect(shown.map((item) => [item.later, item.mesh !== null])).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(mine().missing).toEqual([]);
    // Someone else's old share: the way on is named.
    policy.grants.push(
      grant({
        grantee: { type: "user", id: other, chainRootKeyId: newRoot },
        permissions: ["VIEW", "SSH"],
      }),
    );
    mesh = null;
    await expect(plan(joinEdit)).rejects.toThrow("李老師");
  });

  test("joining signs the proposal as it is; a joined machine has nothing to sign", async () => {
    const [first] = await sign(shareEdit(share()));
    expect(first!.mesh!.policy.version).toBe(1);
    expect(nothingLeft(await plan(joinEdit))).toBe(true);
  });
});

describe("SSH that is off", () => {
  beforeEach(() => {
    policy.ssh = {
      enabled: false,
      portalCert: false,
      accountMap: [
        { grantee: { type: "user", id: other, chainRootKeyId: newRoot }, accounts: ["li"] },
      ],
    };
    policy.grants = [
      grant({
        grantee: { type: "user", id: other, chainRootKeyId: newRoot },
        permissions: ["VIEW", "SSH"],
        sshAccounts: ["li"],
      }),
    ];
    policy.adminsAllowed.sshAccounts = ["root"];
  });

  test("is turned on in the same version, which names everyone it lets in again", async () => {
    const [first] = await sign(shareEdit(share({ accounts: ["alice"] }), { turnOn: true }));
    expect(policy.ssh).toMatchObject({ enabled: true, portalCert: true });
    const text = lines(first!);
    expect(text).toContain("開啟 gpu1 的 SSH 服務");
    expect(text).toContain("這些人也能再登入：李老師（li）、Portal 管理員（root）");
    expect(mine().missing).toEqual([]);
  });

  test("sharing a service leaves it off", async () => {
    const [first] = await sign(shareEdit(share({ services: ["jupyter"] }), { turnOn: true }));
    expect(policy.ssh.enabled).toBe(false);
    expect(lines(first!)).not.toContain("再登入");
  });
});

describe("停止分享", () => {
  test("everything a request to Connect can end needs no signature", async () => {
    await sign(shareEdit(share({ services: ["jupyter"], accounts: ["alice"] })));
    const row = mine();
    expect(revocable(detail(), row)).toEqual([policy.grants[0]!.id]);
    expect(stopNeedsSignature(detail(), row)).toBe(false);
    revoked = policy.grants;
    policy.grants = [];
    expect(rows()).toEqual([]);
  });

  test("an older port rule of its own takes one, and leaves everyone else", async () => {
    policy.grants = [grant()];
    const stranger = rule({
      grantee: { type: "user", id: other, chainRootKeyId: newRoot },
      ports: tcp(8888),
    });
    mesh = [ownerRule, rule({ ports: tcp(9000) }), stranger];
    expect(stopNeedsSignature(detail(), mine())).toBe(true);
    revoked = policy.grants;
    policy.grants = [];
    // The signature cancelled: the row says exactly what remains.
    expect(accessWords(mine())).toBe("TCP 9000");
    const [rest] = await sign(stopEdit(`user/${friend}`, "王小明"));
    expect(rest!.policy).toBeNull();
    expect(mesh).toEqual([ownerRule, stranger]);
  });

  test("what is left is read again after the stops, not taken from the page", async () => {
    policy.grants = [grant()];
    mesh = [ownerRule, rule({ id: policy.grants[0]!.id }), rule({ ports: tcp(9000) })];
    // The page had not read the rules: it knew of no signature.
    expect(stopNeedsSignature(detail(), rows("unknown")[0]!)).toBe(false);
    const row = mine();
    revoked = policy.grants;
    policy.grants = [];
    expect(await rulesLeft(detail(), row.key)).toMatchObject([{ ports: tcp(9000) }]);
    // Asked twice, a rule whose grant is already stopped needs no signature.
    expect(stopNeedsSignature(detail(), { ...row, mesh: [row.mesh[0]!] })).toBe(false);
    spyOn(api, "getPolicyDraft").mockRejectedValue(new ConnectError("", 503, "unavailable"));
    await expect(rulesLeft(detail(), row.key)).rejects.toMatchObject({ httpStatus: 503 });
    spyOn(api, "getPolicyDraft").mockRejectedValue(
      new ConnectError("", 409, "mesh_review_required"),
    );
    expect(await rulesLeft(detail(), row.key)).toEqual([]);
  });
});

describe("a login that was turned off without a signature", () => {
  /** As Connect's draft folds it in: SSH stays allowed, for no account. */
  const turnOff = () => {
    reductions = [
      { id: "r1", kind: "remove_grantee_account", target: `${friend}:alice` } as Reduction,
    ];
    const listed = detail();
    policy.grants[0]!.sshAccounts = [];
    policy.ssh.accountMap = policy.ssh.accountMap.map((item) => ({ ...item, accounts: [] }));
    spyOn(api, "getMachine").mockResolvedValue(listed);
    return listed;
  };

  test("is no longer said, and editing the share does not bring it back", async () => {
    await sign(shareEdit(share({ services: ["jupyter"], accounts: ["alice"] })));
    const [row] = mergeAccess(turnOff(), mesh!);
    expect(accessWords(row!)).toBe("jupyter");
    expect(row!.missing).toEqual([]);
    const next = await plan(shareEdit({ ...shareOf(row!), expiresAt: later(1) }));
    const [stored] = next.policy!.prepared.input.document.grants as PolicyGrant[];
    expect(stored).toMatchObject({ permissions: ["VIEW"], sshAccounts: [] });
  });

  test("stays off when something else is signed, and can be given again", async () => {
    await sign(shareEdit(share({ accounts: ["alice"] })));
    turnOff();
    const other = await plan({
      policy: () => [{ kind: "set-public-route", name: "jupyter", value: true }],
    });
    const grantsOf = (next: AccessPlan) =>
      next.policy!.prepared.input.document.grants as PolicyGrant[];
    expect(grantsOf(other)[0]).toMatchObject({ permissions: ["VIEW"], sshAccounts: [] });
    expect(lines(other)).toContain("改為讓 王小明 在 gpu1 上查看");
    // Alone it is no reason to ask for a signature.
    expect((await plan({ policy: () => [] })).policy).toBeNull();
    const again = await plan(loginEdit(friend, ["bob"]));
    expect(grantsOf(again)[0]).toMatchObject({
      permissions: ["VIEW", "SSH"],
      sshAccounts: ["bob"],
    });
  });
});

describe("the web terminal", () => {
  const network = (terminal: boolean): NetworkSnapshot => ({
    nodes: [
      {
        id,
        owner: "",
        name: "gpu1",
        kind: "LAB",
        online: true,
        address: "10.77.0.9",
        canOpen: true,
      },
    ],
    selectors: [{ id: "t", type: "web-terminal", label: "網頁終端機", members: ["web-terminal"] }],
    grants: terminal ? [{ to: id, selector: "t", ssh: true, ports: tcp(22) }] : [],
  });
  const me = (accounts: string[]) => ({ id, sshLogin: { accounts, sameNameDefault: false } });
  const state = (grants: MeshGrant[]) => ({ grants, joined: true, renewed: false });
  const lab = setIngress([], [], "web-terminal", ["lab"]);

  test("a signer knows; a member only learns when the machine lets no terminal in", () => {
    expect(terminalAllowed(me(["lab"]), state(lab), null)).toBe(true);
    expect(terminalAllowed(me(["alice"]), state(lab), null)).toBe(false);
    expect(terminalAllowed(me(["lab"]), { ...state(lab), joined: false }, null)).toBe(false);
    expect(terminalAllowed(me(["lab"]), { ...state(lab), renewed: true }, null)).toBe(false);
    expect(terminalAllowed(me(["lab"]), null, network(true))).toBe("unknown");
    expect(terminalAllowed(me(["lab"]), null, network(false))).toBe(false);
    expect(terminalAllowed(me(["lab"]), null, { ...network(false), nodes: [] })).toBe("unknown");
    expect(terminalAllowed(me(["lab"]), null, null)).toBe("unknown");
  });

  test("the reason comes after the account and before the machine being offline", () => {
    const base = { online: false, sshEnabled: true, accounts: 1, terminalAllowed: false } as const;
    expect(terminalBlockedReason({ ...base, accounts: 0 })).toBe("沒有可登入的本機帳號");
    expect(terminalBlockedReason(base)).toBe("終端機尚未允許這個帳號");
    expect(terminalBlockedReason({ ...base, terminalAllowed: "unknown" })).toBe("機器離線");
    expect(terminalBlockedReason({ ...base, online: true, terminalAllowed: true })).toBeNull();
  });

  test("a changed login moves with the person's rule, the owner's machines and the terminal", async () => {
    await sign(shareEdit(share({ accounts: ["alice"] })));
    await sign(loginEdit(friend, ["bob"]));
    expect(policy.grants[0]!.sshAccounts).toEqual(["bob"]);
    expect(theirRule()!.sshAccounts).toEqual(["bob"]);
    expect(terminalAccounts(mesh!)).toEqual(["bob"]);
    // The owner's other machines had no SSH: changing the login does not give it to them.
    await sign(loginEdit(owner, ["lin"]));
    expect(mesh!.find((item) => item.id === ownerRule.id)).toEqual(ownerRule);
    expect(terminalAccounts(mesh!)).toEqual(["bob", "lin"]);
    await sign(ownerSshEdit("lin"));
    await sign(loginEdit(owner, ["root"]));
    expect(mesh!.find((item) => item.id === ownerRule.id)).toMatchObject({ sshAccounts: ["root"] });
  });

  test("允許 also turns on what the login needs; an administrator's account is not made theirs", async () => {
    policy.ssh.portalCert = false;
    const [own] = await sign(myTerminalEdit(owner, ["lin"], { given: false }));
    expect(lines(own!)).toContain("允許用 HsuLab 帳號登入 gpu1");
    // Which account, also when it is not the version's main change.
    expect(lines(own!)).toContain("登入 gpu1 時的本機帳號：林小華（lin）");
    expect(policy.ssh.accountMap.map((entry) => entry.accounts)).toEqual([["lin"]]);
    expect(terminalAccounts(mesh!)).toEqual(["lin"]);
    policy.adminsAllowed.sshAccounts = ["root"];
    await sign(myTerminalEdit(owner, ["root"], { given: true }));
    expect(policy.ssh.accountMap.map((entry) => entry.accounts)).toEqual([["lin"]]);
    expect(terminalAccounts(mesh!)).toEqual(["lin", "root"]);
  });

  test("a same-name default is written as an account first, and joins only when asked", async () => {
    mesh = null;
    versions.mesh = 0;
    const [quiet] = await sign(loginEdit(owner, ["lin"]));
    expect(quiet!.mesh).toBeNull();
    expect(mesh).toBeNull();
    await sign(loginEdit(owner, ["lin"], { join: true }));
    expect(terminalAccounts(mesh!)).toEqual(["lin"]);
  });

  test("a login the terminal cannot take is still changed", async () => {
    await sign(shareEdit(share({ accounts: ["alice"] })));
    // HsuLab logins off: nobody's account can be in the terminal.
    policy.ssh.portalCert = false;
    await sign(loginEdit(friend, ["bob"]));
    expect(policy.grants[0]!.sshAccounts).toEqual(["bob"]);
    expect(terminalAccounts(mesh!)).toEqual([]);
    policy.ssh.portalCert = true;
    expect(mine().missing).toEqual(["terminal"]);
  });

  test("a changed login says so when the machine cannot join yet, and asks for one signature", async () => {
    policy.grants = [grant({ permissions: ["VIEW", "SSH"] })];
    mesh = null;
    versions.mesh = 0;
    expect((await plan(loginEdit(friend, ["alice"]))).later).toBe(false);
    expect((await plan(shareEdit(share({ accounts: ["alice"] })))).later).toBe(true);
  });

  test("an account nobody was given is refused with a reason", async () => {
    await expect(plan(terminalEdit(["ghost"]))).rejects.toMatchObject({ code: "terminal_account" });
  });

  test("turning one off leaves the others", async () => {
    policy.adminsAllowed.sshAccounts = ["lab", "root"];
    await sign(terminalEdit(["lab", "root"]));
    await sign(terminalEdit(["root"], false));
    expect(terminalAccounts(mesh!)).toEqual(["lab"]);
  });
});

test("someone who does not sign the machine is refused before anything is prepared", async () => {
  const theirs = detail({ mine: false });
  expect(await readMesh(theirs)).toBeNull();
  await expect(planAccess(theirs, joinEdit, namesFor)).rejects.toMatchObject({
    code: "not_a_signer",
  });
  expect(mergeAccess(theirs, "unknown")).toEqual([] as AccessRow[]);
});

test("the signed bytes carry no share that ended", async () => {
  revoked = [grant()];
  const next = await plan(shareEdit(share({ services: ["jupyter"] })));
  const document = next.policy!.prepared.input.document as JsonObject;
  expect((document.grants as unknown as PolicyGrant[]).map((item) => item.id)).not.toContain(
    revoked[0]!.id,
  );
});

test("only the machine policy's grants count as held when a request is answered", () => {
  // A Mesh rule alone: its end is not one to keep, and the form asks for one.
  expect(heldBy({ grants: [] })).toEqual({ accounts: [], end: undefined });
  const draft = {
    services: ["jupyter"],
    every: false,
    ssh: false,
    more: "none" as const,
    ports: { TCP: "", UDP: "" },
    duration: "keep" as const,
    ...heldBy({ grants: [] }),
  };
  const ask = { who, name: "王小明", forward: false, ssh: true, accounts: ["alice"] };
  expect(answerDraft(draft, { ...ask, durationSec: 86_400 }, true)).toMatchObject({
    services: ["jupyter"],
    duration: "ask",
  });
  const end = later(2);
  const grants = [grant({ sshAccounts: ["alice"], expiresAt: end }), grant()] as never;
  expect(heldBy({ grants })).toEqual({ accounts: ["alice"], end });
});

test("an end that passed before the signature is set again", async () => {
  const edit = shareEdit(share({ accounts: ["alice"], lasts: 60 }));
  const real = Date.now();
  const clock = spyOn(Date, "now").mockReturnValue(real);
  const policyAt = (at: number) =>
    edit.policy!({
      policy: { ...policy, issuedAt: new Date(at).toISOString() },
      mesh: [],
    } as never);
  const endOf = (changes: ReturnType<typeof policyAt>) =>
    changes.flatMap((change) => (change.kind === "set-grant" ? [change.grant.expiresAt] : []))[0]!;
  const first = endOf(policyAt(real));
  expect(endOf(policyAt(real + 30_000))).toBe(first);
  expect(Date.parse(endOf(policyAt(real + 90_000)))).toBeGreaterThan(real + 90_000);
  clock.mockRestore();
});
