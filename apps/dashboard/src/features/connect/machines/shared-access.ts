import type { Machine } from "../api/types";
import type { NetworkGrant, NetworkSnapshot } from "../network/model";

/*
 * What other people's machines let me do, one entry per machine: the permissions shared with me
 * and the ports my own computers may reach. services/usable.ts names what is behind them.
 */

type OwnMachine = Pick<Machine, "id" | "kind" | "mine" | "name">;
/** One rule that lets me in. `from`: which of my computers it covers; none when I have none yet. */
export type PortRule = {
  source: string;
  from: string[];
  /** 我的其他機器, on a machine of mine: the only rule whose accounts a computer logs in with. */
  owner: boolean;
} & Pick<NetworkGrant, "ports" | "ssh">;
export type PortShare = { node: NetworkSnapshot["nodes"][number]; rules: PortRule[] };

/** My computers: what a port share is used from. */
export const ownComputers = <T extends Pick<Machine, "kind" | "mine">>(machines: readonly T[]) =>
  machines.filter((machine) => machine.mine && machine.kind === "PERSONAL");

/**
 * Every rule that lets me in somewhere, my own machines included, by machine ID. A source is mine
 * when it lists one of my computers or Connect marks it as mine; never by its account label, which
 * may be stale or shared.
 */
export function myRules(
  network: NetworkSnapshot,
  machines: readonly OwnMachine[],
): Map<string, PortShare> {
  const own = ownComputers(machines);
  const ownIds = new Set(own.map((machine) => machine.id));
  const sources = new Map<string, { label: string; from: string[]; owner: boolean }>();
  for (const s of network.selectors) {
    if (s.type === "gateway" || s.type === "web-terminal") continue;
    const members = new Set(s.members);
    const matching = own.filter((machine) => members.has(machine.id));
    if (!matching.length && !s.mine) continue;
    const via =
      s.type === "owner-machines"
        ? "你的機器"
        : s.type === "user"
          ? "直接分享"
          : `${s.type === "role" ? "角色" : "機器群組"} · ${s.label}`;
    sources.set(s.id, {
      label:
        !matching.length || matching.length === own.length
          ? via
          : `${via}（${matching.map((machine) => machine.name).join("、")}）`,
      from: matching.map((machine) => machine.id),
      owner: s.type === "owner-machines",
    });
  }
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const shares = new Map<string, PortShare>();
  for (const grant of network.grants) {
    const node = nodes.get(grant.to);
    const source = sources.get(grant.selector);
    // 我的其他機器 is a rule between the owner's own machines only.
    if (!node || !source || (source.owner && !ownIds.has(node.id))) continue;
    const share = shares.get(node.id) ?? { node, rules: [] };
    share.rules.push({
      source: source.label,
      from: source.from.filter((id) => id !== node.id),
      owner: source.owner,
      ports: grant.ports,
      ssh: grant.ssh,
    });
    shares.set(node.id, share);
  }
  return shares;
}

/** The ports of other people's machines shared with me, by machine ID. */
export function portShares(
  network: NetworkSnapshot,
  machines: readonly OwnMachine[],
): Map<string, PortShare> {
  const own = new Set(ownComputers(machines).map((machine) => machine.id));
  return new Map([...myRules(network, machines)].filter(([id]) => !own.has(id)));
}

export type SharedMachine = {
  id: string;
  name: string;
  kind: Machine["kind"];
  os: string | null;
  owner: string;
  online: boolean;
  lastSeen: number;
  /** Its page opens; otherwise only its ports are known. */
  canOpen: boolean;
  machine?: Machine;
  share?: PortShare;
};

const opensPort = (share?: PortShare) =>
  !!share?.rules.some((rule) => rule.ports === "all" || rule.ports.length > 0);

/**
 * Whether a listed machine is already mine to use: a permission, a port, or the right to sign for
 * it. A lab machine that only shows me its status is not: it stays where 請求存取 is.
 */
const usable = (machine: Machine, share?: PortShare) =>
  machine.permissions.length > 0 ||
  machine.canSign ||
  opensPort(share) ||
  (machine.kind === "PERSONAL" && !!share);

/** Every machine of someone else that I can use in some way, once each. */
export function sharedMachines(
  machines: readonly Machine[],
  shares: ReadonlyMap<string, PortShare>,
): SharedMachine[] {
  const rows = new Map<string, SharedMachine>();
  const listed = new Set(machines.map((machine) => machine.id));
  for (const machine of machines) {
    const share = shares.get(machine.id);
    if (machine.mine || !usable(machine, share)) continue;
    rows.set(machine.id, {
      id: machine.id,
      name: machine.name,
      kind: machine.kind,
      os: machine.os,
      owner: machine.ownerName ?? share?.node.owner ?? "",
      online: machine.online,
      lastSeen: Date.parse(machine.lastOnlineAt ?? "") || 0,
      canOpen: true,
      machine,
      share,
    });
  }
  for (const [id, share] of shares) {
    if (listed.has(id)) continue;
    const { node } = share;
    rows.set(id, {
      id,
      name: node.name,
      kind: node.kind,
      os: null,
      owner: node.owner,
      online: node.online,
      lastSeen: 0,
      canOpen: node.canOpen,
      share,
    });
  }
  return [...rows.values()];
}
