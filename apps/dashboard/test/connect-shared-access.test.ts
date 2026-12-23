import { expect, test } from "bun:test";
import { machineQueryDefaults } from "../src/features/connect/machines/filter";
import { myGrants } from "../src/features/connect/machines/my-access";
import {
  accessWords,
  filterShared,
  portShares,
  sharedDetail,
  sharedMachines,
} from "../src/features/connect/machines/shared-access";
import type { Grant, Machine } from "../src/features/connect/api/types";
import type { NetworkSnapshot } from "../src/features/connect/network/model";

const machine = (id: string, more: Partial<Machine> = {}) =>
  ({
    id,
    name: id,
    kind: "PERSONAL",
    mine: false,
    permissions: [],
    os: null,
    hostname: null,
    online: true,
    lastOnlineAt: null,
    ...more,
  }) as Machine;
const laptop = machine("laptop", { mine: true });
const node = (id: string, more: object = {}) => ({
  id,
  name: id,
  kind: "LAB" as const,
  address: "10.77.1.5",
  online: true,
  owner: "",
  canOpen: false,
  ...more,
});
const tcp = (from: number, to = from) => ({ proto: "TCP" as const, from, to });
const graph: NetworkSnapshot = {
  nodes: [
    node("gpu"),
    node("laptop", { kind: "PERSONAL" }),
    node("nas", { kind: "PERSONAL", owner: "chen" }),
  ],
  selectors: [
    { id: "person", type: "user", label: "member", members: ["laptop"] },
    { id: "role", type: "role", label: "同學", members: ["laptop"] },
    { id: "group", type: "group", label: "研究", members: ["laptop"] },
    { id: "other", type: "user", label: "member", members: ["lab", "other"] },
    { id: "owner", type: "owner-machines", label: "本人", members: ["laptop"] },
    { id: "gateway", type: "gateway", label: "網址", members: ["laptop"] },
    { id: "term", type: "web-terminal", label: "終端", members: ["laptop"] },
  ],
  grants: [
    { selector: "person", to: "gpu", ports: [], ssh: false },
    { selector: "role", to: "gpu", ports: [tcp(9000, 9010)], ssh: false },
    { selector: "group", to: "gpu", ports: [tcp(22)], ssh: true },
    { selector: "person", to: "nas", ports: [tcp(8080)], ssh: false },
    ...["other", "owner", "gateway", "term", "missing"].map((selector) => ({
      selector,
      to: "gpu",
      ports: "all" as const,
      ssh: true,
    })),
    ...["laptop", "missing"].map((to) => ({ selector: "person", to, ports: [], ssh: false })),
  ],
};

test("only direct, role and group rules for my own computers count", () => {
  const shares = portShares(graph, [laptop, machine("other"), machine("lab", { kind: "LAB" })]);
  expect([...shares.keys()]).toEqual(["gpu", "nas"]);
  expect(shares.get("gpu")?.rules.map((rule) => rule.source)).toEqual([
    "直接分享",
    "角色 · 同學",
    "機器群組 · 研究",
  ]);
  // The account label is never trusted: without one of my machines in it, a source is not mine.
  expect(portShares(graph, [machine("other")]).size).toBe(0);
});

test("a source Connect marks as mine counts without a machine of my own", () => {
  const marked = {
    ...graph,
    selectors: graph.selectors.map((s) =>
      s.id === "person" ? { ...s, members: [], mine: true } : s,
    ),
  };
  const shares = portShares(marked, []);
  expect([...shares.keys()].sort()).toEqual(["gpu", "laptop", "nas"]);
  expect(shares.get("nas")?.rules[0]?.source).toBe("直接分享");
});

test("a machine shared both ways is one row that says everything it allows", () => {
  const items = [
    laptop,
    machine("gpu", { kind: "LAB", permissions: ["VIEW", "FORWARD"], ownerName: "李老師" }),
    machine("idle", { kind: "LAB" }),
  ];
  const rows = sharedMachines(items, portShares(graph, items));
  expect(rows.map((row) => row.id)).toEqual(["gpu", "nas"]);
  expect(sharedDetail(rows[0]!)).toBe("實驗室 · 可用 SSH、使用服務、連接埠 9000–9010、22");
  expect(sharedDetail(rows[1]!)).toBe("chen · 可用連接埠 8080");
  // Only ports are shared: there is no page to open.
  expect(rows.map((row) => row.canOpen)).toEqual([true, false]);
});

test("a row says whose it is, that I sign for it, and when my access ends", () => {
  const detail = sharedDetail({
    kind: "PERSONAL",
    owner: "李老師",
    machine: machine("pc", {
      permissions: ["VIEW", "SSH"],
      canSign: true,
      myGrantExpiresAt: new Date(Date.now() + 2.5 * 3_600_000).toISOString(),
    }),
  });
  expect(detail).toBe("李老師 · 可用 SSH · 你是簽署者 · 剩 3 小時");
  expect(accessWords({ machine: machine("pc", { permissions: ["VIEW"] }) })).toBe("可查看狀態");
});

test("the list is searched by address, port and source, and filtered by kind and presence", () => {
  const rows = sharedMachines([laptop], portShares(graph, [laptop]));
  const find = (query: object) =>
    filterShared(rows, { ...machineQueryDefaults, ...query }).map((row) => row.id);
  expect(find({ q: "10.77.1.5 同學 9000" })).toEqual(["gpu"]);
  expect(find({ kind: "PERSONAL" })).toEqual(["nas"]);
  expect(find({ state: "offline" })).toEqual([]);
});

test("my shares leave out other people's, ended ones and one an extension replaced", () => {
  const now = Date.parse("2026-12-24T00:00:00Z");
  const grant = (id: string, more: Partial<Grant> = {}) =>
    ({
      id,
      grantee: { type: "user", id: "me" },
      permissions: ["VIEW", "SSH"],
      sshAccounts: ["lin"],
      deviceKeyId: null,
      expiresAt: "2026-12-24T04:00:00Z",
      revokedAt: null,
      ...more,
    }) as Grant;
  const viewer = { id: "me", isAdmin: false };
  const ids = (grants: Grant[], who = viewer) =>
    myGrants({ grants, grantId: null }, who, now).map((item) => item.id);
  const role = grant("role", { grantee: { type: "role", id: "r" }, permissions: ["VIEW"] });
  expect(
    ids([
      grant("a"),
      grant("ended", { expiresAt: "2026-12-23T00:00:00Z" }),
      grant("theirs", { grantee: { type: "user", id: "you" } }),
    ]),
  ).toEqual(["a"]);
  expect(ids([grant("a"), grant("longer", { expiresAt: "2026-12-25T00:00:00Z" })])).toEqual([
    "longer",
  ]);
  // Another account, or only one computer, is not a replacement.
  expect(ids([grant("a"), grant("b", { expiresAt: null, sshAccounts: ["lab"] })])).toHaveLength(2);
  expect(ids([grant("a"), grant("b", { expiresAt: null, deviceKeyId: "k" })])).toHaveLength(2);
  expect(ids([role])).toEqual(["role"]);
  // An administrator is sent every role's share, theirs or not.
  expect(ids([role], { ...viewer, isAdmin: true })).toEqual([]);
});

// Carried over from PR #29: what I can already use is never offered as a request, and the rest is.
test("a lab machine moves out of 請求存取 only when I can use or manage it", () => {
  const machines = [
    machine("nas", { kind: "LAB" }),
    machine("status", { kind: "LAB" }),
    machine("closed", { kind: "LAB" }),
    machine("ssh", { kind: "LAB", permissions: ["SSH"] }),
    machine("signer", { kind: "LAB", canSign: true }),
  ];
  const share = (id: string, ports: ReturnType<typeof tcp>[]) =>
    [id, { node: node(id), rules: [{ source: "直接分享", ports, ssh: false }] }] as const;
  const rows = sharedMachines(machines, new Map([share("nas", [tcp(445)]), share("status", [])]));
  expect(rows.map((row) => row.id)).toEqual(["nas", "ssh", "signer"]);
  expect(accessWords(rows[2]!)).toBe("可管理");
});
