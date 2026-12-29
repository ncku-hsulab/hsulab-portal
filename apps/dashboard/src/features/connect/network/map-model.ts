import type { NetworkSnapshot } from "./model";
import { serviceLabels, type UsableMachine } from "../services/usable";

/*
 * The network as I see it: my computers in the middle, the machines I can use around them, the console
 * also shows the rest of the lab. Pure, for the drawing and its tests.
 */

export type MapNode = {
  id: string;
  name: string;
  owner: string;
  online: boolean;
  /** What I can use there: 「SMB」, 「SSH」. Empty: nothing. */
  labels: string[];
  /** My computers that reach it. */
  from: string[];
};
export type MapGroup = { owner: string; nodes: MapNode[] };
export type MapView = {
  /** My computers. */
  mine: MapNode[];
  /** The machines I can use, on the two sides of mine. */
  sides: [MapGroup[], MapGroup[]];
  /** Every other machine, by owner. */
  rest: MapGroup[];
};

const LAB = "實驗室";
const collator = new Intl.Collator("zh-TW", { numeric: true });

/** The laboratory first, then people by name; in a group, machines by name. */
export function byOwner(nodes: readonly MapNode[]): MapGroup[] {
  const groups = new Map<string, MapNode[]>();
  for (const node of nodes) groups.set(node.owner, [...(groups.get(node.owner) ?? []), node]);
  return [...groups]
    .map(([owner, list]) => ({
      owner,
      nodes: list.sort((a, b) => collator.compare(a.name, b.name)),
    }))
    .sort(
      (a, b) =>
        Number(b.owner === LAB) - Number(a.owner === LAB) || collator.compare(a.owner, b.owner),
    );
}

/** A caption is worth about half a machine. */
const weight = (group: MapGroup) => group.nodes.length + 0.5;

/** Two sides of about the same height, in order. One long group is shared between them. */
export function twoSides(groups: readonly MapGroup[]): [MapGroup[], MapGroup[]] {
  const [only] = groups;
  if (groups.length === 1 && only && only.nodes.length > 1) {
    const half = Math.ceil(only.nodes.length / 2);
    return [
      [{ ...only, nodes: only.nodes.slice(0, half) }],
      [{ ...only, nodes: only.nodes.slice(half) }],
    ];
  }
  const sides: [MapGroup[], MapGroup[]] = [[], []];
  const height = [0, 0];
  for (const group of groups) {
    const side = height[0]! <= height[1]! ? 0 : 1;
    sides[side].push(group);
    height[side]! += weight(group);
  }
  return sides;
}

export function mapView(
  network: NetworkSnapshot,
  usable: readonly UsableMachine[],
  scope: "workspace" | "console",
): MapView {
  const known = new Map(usable.map((machine) => [machine.id, machine]));
  const mine: MapNode[] = [];
  const lit: MapNode[] = [];
  const rest: MapNode[] = [];
  for (const node of network.nodes) {
    const machine = known.get(node.id);
    if (scope === "workspace" && !machine) continue;
    const labels = serviceLabels(machine?.services ?? []);
    const item = {
      id: node.id,
      name: node.name,
      owner: node.kind === "LAB" ? LAB : node.owner || "其他成員",
      online: node.online,
      labels,
      from: machine?.from ?? [],
    };
    (machine?.mine && node.kind === "PERSONAL" ? mine : labels.length ? lit : rest).push(item);
  }
  mine.sort((a, b) => collator.compare(a.name, b.name));
  return { mine, sides: twoSides(byOwner(lit)), rest: byOwner(rest) };
}

/** Only the machines a search names, by name or owner; my own computers always stay. */
export function searchMap(view: MapView, text: string): MapView {
  const q = text.trim().toLowerCase();
  if (!q) return view;
  const keep = (groups: readonly MapGroup[]) =>
    groups.flatMap((group) => {
      const nodes = group.owner.toLowerCase().includes(q)
        ? group.nodes
        : group.nodes.filter((node) =>
            [node.name, ...node.labels].some((part) => part.toLowerCase().includes(q)),
          );
      return nodes.length ? [{ ...group, nodes }] : [];
    });
  return {
    mine: view.mine,
    sides: [keep(view.sides[0]), keep(view.sides[1])],
    rest: keep(view.rest),
  };
}

/** Whether the search names anything on the map, my own computers included. */
export const foundInMap = (view: MapView, text: string) => {
  const q = text.trim().toLowerCase();
  return (
    view.rest.length > 0 ||
    view.sides.some((side) => side.length > 0) ||
    view.mine.some((node) => [node.name, ...node.labels].some((p) => p.toLowerCase().includes(q)))
  );
};

export type MapTraffic = {
  from: string;
  to: string;
  path: "lan" | "direct" | "relay" | "unknown";
  txBps: number;
  rxBps: number;
  txBytes: number;
  rxBytes: number;
  at: string;
};

/** Traffic between one of my computers and a machine, as my computer sees it. */
export type Flow = {
  computer: string;
  path: MapTraffic["path"];
  /** To the machine, and from it, in bytes a second. */
  out: number;
  in: number;
  bytes: number;
};

/** Each machine's traffic with my computers. Both ends may report a pair: my computer's counts. */
export function flowsOf(
  traffic: readonly MapTraffic[],
  mine: ReadonlySet<string>,
): Map<string, Flow[]> {
  const flows = new Map<string, Flow[]>();
  const add = (machine: string, flow: Flow) => {
    const list = flows.get(machine) ?? [];
    if (list.some((item) => item.computer === flow.computer)) return;
    flows.set(machine, [...list, flow]);
  };
  for (const { from, to, path, txBps, rxBps, txBytes, rxBytes } of traffic)
    if (mine.has(from))
      add(to, { computer: from, path, out: txBps, in: rxBps, bytes: txBytes + rxBytes });
  for (const { from, to, path, txBps, rxBps, txBytes, rxBytes } of traffic)
    if (mine.has(to) && !mine.has(from))
      add(from, { computer: to, path, out: rxBps, in: txBps, bytes: txBytes + rxBytes });
  return flows;
}

/** Which way the larger share goes: 1 to the machine, -1 from it, 0 for none. */
export function direction(flows: readonly Flow[] | undefined): 1 | -1 | 0 {
  const out = flows?.reduce((sum, flow) => sum + flow.out, 0) ?? 0;
  const back = flows?.reduce((sum, flow) => sum + flow.in, 0) ?? 0;
  return out || back ? (out >= back ? 1 : -1) : 0;
}

export type Box = { left: number; right: number; top: number; bottom: number };

/**
 * The line from my computers to a machine, `order` of `count` on its side. Beside them it is one
 * curve through the gap; below them (a phone) a branch off a trunk along the left edge. `flow` is
 * the part traffic moves on: only the branch, since the trunk is everybody's.
 */
export function linePath(
  hub: Box,
  box: Box,
  order: number,
  count: number,
): { line: string; flow: string } {
  const y = (box.top + box.bottom) / 2;
  const right = box.left >= hub.right;
  if (right || box.right <= hub.left) {
    // Leaving from a short stretch of the edge, lines to neighbours never lie on each other.
    const spread = Math.min(9, (hub.bottom - hub.top) / 2 / count);
    const y0 = (hub.top + hub.bottom) / 2 + (order - (count - 1) / 2) * spread;
    const x0 = right ? hub.right : hub.left;
    const x1 = right ? box.left : box.right;
    const mid = (x0 + x1) / 2;
    const line = `M${x0},${y0} C${mid},${y0} ${mid},${y} ${x1},${y}`;
    return { line, flow: line };
  }
  const trunk = hub.left + 14;
  const r = Math.min(12, box.left - trunk);
  const branch = `V${y - r} Q${trunk},${y} ${trunk + r},${y} H${box.left}`;
  return {
    line: `M${trunk},${hub.bottom} ${branch}`,
    flow: `M${trunk},${Math.max(hub.bottom, y - 40)} ${branch}`,
  };
}
