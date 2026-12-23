import { expect, test } from "bun:test";
import { sharedTargets, filterTargets } from "../src/features/connect/machines/shared-ports";
import { labRows } from "../src/features/connect/machines/list";
import type { Machine } from "../src/features/connect/api/types";
import { machineQueryDefaults } from "../src/features/connect/machines/filter";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
const mine = {
  id: "mine",
  name: "laptop",
  kind: "PERSONAL",
  mine: true,
  lastOnlineAt: null,
} as const;
const machines = [
  mine,
  { ...mine, id: "lab", kind: "LAB" as const },
  { ...mine, id: "other", mine: false },
];
const node = {
  id: "gpu",
  name: "gpu",
  kind: "LAB",
  address: "10.77.1.5",
  online: true,
  owner: "",
  canOpen: false,
} as const;
const graph: NetworkSnapshot = {
  nodes: [node, { ...node, id: "mine", kind: "PERSONAL" }],
  selectors: [
    { id: "person", type: "user", label: "member", members: ["mine"] },
    { id: "role", type: "role", label: "同學", members: ["mine"] },
    { id: "group", type: "group", label: "研究", members: ["mine"] },
    { id: "other", type: "user", label: "member", members: ["lab", "other"] },
    { id: "owner", type: "owner-machines", label: "本人", members: ["mine"] },
    { id: "gateway", type: "gateway", label: "網址", members: ["mine"] },
    { id: "term", type: "web-terminal", label: "終端", members: ["mine"] },
  ],
  grants: [
    { selector: "person", to: "gpu", ports: [], ssh: false },
    { selector: "role", to: "gpu", ports: [{ proto: "TCP", from: 9000, to: 9010 }], ssh: false },
    { selector: "group", to: "gpu", ports: "all", ssh: false },
    ...["other", "owner", "gateway", "term", "missing"].map((selector) => ({
      selector,
      to: "gpu",
      ports: [],
      ssh: false,
    })),
    ...["mine", "missing"].map((to) => ({ selector: "person", to, ports: [], ssh: false })),
  ],
};
test("only direct, role and group grants to my personal machines appear, grouped by remote target", () => {
  const targets = sharedTargets(graph, machines);
  expect(targets).toHaveLength(1);
  expect(targets[0]?.rules).toEqual([
    "直接分享 · 只讀，僅能查看狀態",
    "角色 · 同學 · TCP 9000–9010",
    "機器群組 · 研究 · 所有 TCP、UDP 連接埠及 ping · 未授權 SSH 登入",
  ]);
  expect(sharedTargets(graph, machines.slice(1))).toEqual([]);
});
test("filter Mesh-only targets by IP, ports, source, kind and presence", () => {
  const targets = sharedTargets(graph, machines);
  expect(
    filterTargets(targets, { ...machineQueryDefaults, q: "10.77.1.5 同學 9000" }),
  ).toHaveLength(1);
  expect(filterTargets(targets, { ...machineQueryDefaults, state: "offline" })).toEqual([]);
  expect(filterTargets(targets, { ...machineQueryDefaults, kind: "PERSONAL" })).toEqual([]);
});

test("a lab machine the Mesh already shares is not offered as a request", () => {
  const lab = (id: string, extra = {}) =>
    ({
      id,
      name: id,
      kind: "LAB",
      permissions: [],
      canSign: false,
      ...extra,
    }) as unknown as Machine;
  const machines = [
    lab("nas"),
    lab("status"),
    lab("closed"),
    lab("ssh", { permissions: ["SSH"] }),
    lab("signer", { canSign: true }),
  ];
  const shared = [
    { id: "nas", connects: true },
    { id: "status", connects: false },
    { id: "ssh", connects: true },
    { id: "signer", connects: true },
  ];
  expect(labRows(machines, shared).map((m) => m.id)).toEqual(["status", "closed", "ssh", "signer"]);
  expect(labRows(machines, [])).toHaveLength(5);
});
