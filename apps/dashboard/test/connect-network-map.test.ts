import { expect, test } from "bun:test";
import {
  byOwner,
  direction,
  flowsOf,
  foundInMap,
  linePath,
  mapView,
  searchMap,
  twoSides,
  type MapNode,
  type MapTraffic,
} from "../src/features/connect/network/map-model";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import { serviceType } from "../src/features/connect/services/types";
import type { UsableMachine } from "../src/features/connect/services/usable";

const net = (id: string, more: Partial<NetworkSnapshot["nodes"][number]> = {}) => ({
  id,
  name: id,
  kind: "PERSONAL" as const,
  owner: "chen",
  address: "10.77.1.5",
  online: true,
  canOpen: false,
  ...more,
});
const usable = (id: string, more: Partial<UsableMachine> = {}): UsableMachine => ({
  id,
  name: id,
  kind: "PERSONAL",
  owner: "chen",
  mine: false,
  online: true,
  lastSeen: 0,
  address: null,
  canOpen: true,
  os: null,
  services: [
    {
      key: "smb",
      type: serviceType("smb"),
      name: "files",
      declared: true,
      port: 445,
      ports: "TCP 445",
      sources: [],
    },
  ],
  from: ["laptop"],
  ...more,
});
const node = (id: string, owner = "chen"): MapNode => ({
  id,
  name: id,
  owner,
  online: true,
  labels: [],
  from: [],
});

test("my computers in the middle, what I can use beside them, the rest apart", () => {
  const view = mapView(
    {
      nodes: [
        net("laptop", { owner: "lin" }),
        net("nas", { kind: "LAB", owner: "" }),
        net("other"),
        net("status"),
      ],
      selectors: [],
      grants: [],
    },
    [
      usable("laptop", { mine: true, services: [], from: [] }),
      usable("nas", { kind: "LAB" }),
      // Shared, but nothing to use there.
      usable("status", { services: [] }),
    ],
    "console",
  );
  expect(view.mine.map((item) => item.id)).toEqual(["laptop"]);
  expect(view.sides[0]).toMatchObject([
    { owner: "實驗室", nodes: [{ id: "nas", labels: ["SMB"], from: ["laptop"] }] },
  ]);
  expect(view.sides[1]).toEqual([]);
  expect(view.rest).toMatchObject([{ owner: "chen", nodes: [{ id: "other" }, { id: "status" }] }]);
});

test("the laboratory comes first, and the two sides are about as tall", () => {
  const groups = byOwner([node("z2"), node("z10"), node("a", "amy"), node("lab", "實驗室")]);
  expect(groups.map((group) => group.owner)).toEqual(["實驗室", "amy", "chen"]);
  expect(groups[2]!.nodes.map((item) => item.name)).toEqual(["z2", "z10"]);
  const [left, right] = twoSides(groups);
  expect([left.length, right.length].sort()).toEqual([1, 2]);
  // One owner alone still uses both sides, and no machine is lost.
  const [a, b] = twoSides(byOwner([node("1"), node("2"), node("3")]));
  expect([...a, ...b].flatMap((group) => group.nodes.map((item) => item.id))).toEqual([
    "1",
    "2",
    "3",
  ]);
});

test("a search keeps my computers and finds by machine, owner and service", () => {
  const view = {
    mine: [node("laptop", "lin")],
    sides: [byOwner([{ ...node("nas"), labels: ["SMB"] }]), []] as never,
    rest: byOwner([node("ws", "amy"), node("desk", "ben")]),
  };
  const ids = (text: string) => {
    const found = searchMap(view, text);
    expect(found.mine).toHaveLength(1);
    return [...found.sides.flat(), ...found.rest].flatMap((g) => g.nodes.map((n) => n.id));
  };
  expect(ids("smb")).toEqual(["nas"]);
  expect(ids("AMY")).toEqual(["ws"]);
  expect(ids(" ")).toEqual(["nas", "ws", "desk"]);
  expect(ids("nobody")).toEqual([]);
  // One of my own computers is a find too: the map stays.
  const found = (text: string) => foundInMap(searchMap(view, text), text);
  expect([found("LAPTOP"), found("nas"), found("nobody")]).toEqual([true, true, false]);
});

const sample: MapTraffic = {
  from: "laptop",
  to: "nas",
  path: "lan",
  txBps: 50,
  rxBps: 900,
  txBytes: 300,
  rxBytes: 80,
  at: "2026-12-14T00:01:00Z",
};

test("only traffic of my computers counts, once, whichever end reported it", () => {
  const mine = new Set(["laptop"]);
  const back = { ...sample, from: "nas", to: "laptop", txBps: 900, rxBps: 50 };
  const between = { ...sample, from: "gpu", to: "nas" };
  const seen = [{ computer: "laptop", path: "lan" as const, out: 50, in: 900, bytes: 380 }];
  expect(flowsOf([sample], mine).get("nas")).toEqual(seen);
  expect(flowsOf([back], mine).get("nas")).toEqual(seen);
  expect(flowsOf([back, sample], mine).get("nas")).toEqual(seen);
  expect(flowsOf([between], mine).size).toBe(0);
  expect(direction(seen)).toBe(-1);
  expect(direction([{ ...seen[0]!, in: 0 }])).toBe(1);
  expect(direction([{ ...seen[0]!, in: 0, out: 0 }])).toBe(0);
  expect(direction(undefined)).toBe(0);
});

test("a line ends at the machine: through the gap beside, off the trunk below", () => {
  const hub = { left: 200, right: 300, top: 100, bottom: 200 };
  const beside = linePath(hub, { left: 400, right: 500, top: 0, bottom: 60 }, 0, 1);
  expect(beside.line).toBe("M300,150 C350,150 350,30 400,30");
  expect(beside.flow).toBe(beside.line);
  expect(linePath(hub, { left: 0, right: 100, top: 0, bottom: 60 }, 0, 1).line).toEndWith("100,30");
  const below = linePath(hub, { left: 236, right: 300, top: 400, bottom: 460 }, 0, 1);
  expect(below.line).toStartWith("M214,200 ");
  expect(below.line).toEndWith("H236");
  expect(below.flow).toStartWith("M214,390 ");
});

test("workspace map excludes unrelated machines even with canOpen", () => {
  const network = {
    nodes: [net("laptop"), net("hidden", { canOpen: true }), net("team")],
    selectors: [],
    grants: [],
  };
  const mine = [usable("laptop", { mine: true }), usable("team")];
  const workspace = mapView(network, mine, "workspace");
  expect(foundInMap(searchMap(workspace, "hidden"), "hidden")).toBe(false);
  expect(workspace.sides.flatMap((g) => g).flatMap((g) => g.nodes.map((n) => n.name))).toEqual([
    "team",
  ]);
  expect(mapView(network, mine, "console").rest[0]?.nodes[0]?.name).toBe("hidden");
});
