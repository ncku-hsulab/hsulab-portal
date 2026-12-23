/** Policy describes who may initiate a connection. A peer report only describes
 * bytes observed on a path. Neither is inferred from the other. */
export type MapNode = {
  id: string;
  name: string;
  kind: "LAB" | "PERSONAL" | "GATEWAY" | "TERMINAL";
  owner: string;
  address: string | null;
  online: boolean;
  canOpen?: boolean;
};

export type MapLink = {
  from: string;
  to: string;
  /** Who the rule names (a role, a group); "" when the row already says it. */
  via: string;
  ports: string;
  /** Whether the rule lets its sources log in with SSH; null when it does not reach port 22. */
  ssh: "open" | "closed" | null;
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

export type Pair = { from: string; to: string };
export type Connection = Pair & {
  forward: MapLink[];
  reverse: MapLink[];
  sent?: MapTraffic;
  received?: MapTraffic;
};

export const entrance = (node: MapNode) => node.kind === "GATEWAY" || node.kind === "TERMINAL";
export const groupLabel = (node: MapNode) =>
  entrance(node) ? "入口" : node.kind === "LAB" ? "實驗室" : node.owner || "個人機器";

export const pairKey = (a: string, b: string) => (a < b ? a + "/" + b : b + "/" + a);

/** One line per pair, regardless of the number of rules or reporting peers. */
export function visibleConnections(
  nodes: MapNode[],
  links: MapLink[],
  traffic: MapTraffic[],
  focus?: string,
) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const pairs = new Map<string, Connection>();
  function connection(from: string, to: string) {
    const id = pairKey(from, to);
    let pair = pairs.get(id);
    if (!pair) {
      pair = { from, to, forward: [], reverse: [] };
      pairs.set(id, pair);
    }
    return pair;
  }
  function visible(from: string, to: string) {
    return (
      from !== to && (!focus || focus === from || focus === to) && byId.has(from) && byId.has(to)
    );
  }
  for (const grant of links) {
    if (!visible(grant.from, grant.to)) continue;
    const pair = connection(grant.from, grant.to);
    (pair.from === grant.from ? pair.forward : pair.reverse).push(grant);
  }
  for (const sample of traffic) {
    if (
      !visible(sample.from, sample.to) ||
      !byId.get(sample.from)?.online ||
      !byId.get(sample.to)?.online
    )
      continue;
    const pair = connection(sample.from, sample.to);
    const side = pair.from === sample.from ? "sent" : "received";
    const prior = pair[side];
    if (!prior || Date.parse(prior.at) < Date.parse(sample.at)) pair[side] = sample;
  }
  return pairs;
}

/** Each sender can use a different path. If only one machine reports, its
 * received count covers the other direction, but cannot identify its path. */
export function direction(pair: Connection | undefined, from: string) {
  const forward = pair?.from === from;
  const local = forward ? pair?.sent : pair?.received;
  const remote = forward ? pair?.received : pair?.sent;
  return {
    grants: (forward ? pair?.forward : pair?.reverse) ?? [],
    path: local?.path ?? "unknown",
    bps: local?.txBps ?? remote?.rxBps,
    bytes: local?.txBytes ?? remote?.rxBytes,
    at: local?.at ?? remote?.at,
  };
}

const groupOrder = (n: MapNode) => (entrance(n) ? 0 : n.kind === "LAB" ? 1 : 2);
const collator = new Intl.Collator("zh-TW", { numeric: true });
export function orderedNodes(nodes: MapNode[]) {
  return [...nodes].sort(
    (a, b) =>
      groupOrder(a) - groupOrder(b) ||
      collator.compare(groupLabel(a), groupLabel(b)) ||
      collator.compare(a.name, b.name) ||
      a.id.localeCompare(b.id),
  );
}

// This is a viewport size, not an inventory limit. Keep selected endpoints on
// screen even when the person pages to a different part of the network.
export const pageSize = 10;
export function pageNodes(nodes: MapNode[], page: number, pinned: MapNode[]) {
  const visible = nodes.slice(page * pageSize, (page + 1) * pageSize);
  for (const pin of pinned) {
    if (!visible.some((node) => node.id === pin.id)) visible.push(pin);
  }
  return orderedNodes(visible);
}

export type Position = { node: MapNode; right: boolean; y: number; label?: string };

/** Keep groups together, with the lab facing gateways and personal devices.
 * Split a single long group across banks so both sides remain usable. */
export function arrange(nodes: MapNode[]) {
  const groups = new Map<string, MapNode[]>();
  for (const node of nodes) {
    const key = groupOrder(node) + "/" + groupLabel(node);
    const list = groups.get(key) ?? [];
    list.push(node);
    groups.set(key, list);
  }
  const height = [0, 0];
  const points = new Map<string, Position>();
  function place(list: MapNode[], bank: number) {
    height[bank] += 28;
    for (const [i, node] of list.entries()) {
      points.set(node.id, {
        node,
        right: bank === 1,
        y: height[bank] + 32,
        label: i === 0 ? groupLabel(node) : undefined,
      });
      height[bank] += 76;
    }
  }
  for (const list of groups.values()) {
    const bank =
      height[0] === height[1] ? (list[0].kind === "LAB" ? 1 : 0) : Number(height[0] > height[1]);
    const balanced = Math.ceil((list.length + (height[1 - bank] - height[bank]) / 76) / 2);
    if (list.length > balanced + 1 || (groups.size === 1 && list.length > 1)) {
      place(list.slice(0, balanced), bank);
      place(list.slice(balanced), 1 - bank);
    } else place(list, bank);
  }
  return { points, height: Math.max(...height) };
}
