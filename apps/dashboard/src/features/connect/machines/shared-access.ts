import type { Machine } from "../api/types";
import { grantWordsFor, left } from "../lib/format";
import {
  portLabel,
  portWords,
  sshRule,
  type NetworkGrant,
  type NetworkSnapshot,
} from "../network/model";
import type { MachineQuery } from "./filter";

/*
 * What other people's machines let me do, one entry per machine: the permissions shared with me
 * and the ports my own computers may reach. 分享給我 lists it; a machine's page shows its rules.
 */

type OwnMachine = Pick<Machine, "id" | "kind" | "mine" | "name">;
type PortRule = { source: string } & Pick<NetworkGrant, "ports" | "ssh">;
export type PortShare = { node: NetworkSnapshot["nodes"][number]; rules: PortRule[] };

/** My computers: what a port share is used from. */
export const ownComputers = <T extends Pick<Machine, "kind" | "mine">>(machines: readonly T[]) =>
  machines.filter((machine) => machine.mine && machine.kind === "PERSONAL");

/**
 * The ports of other machines shared with me, by machine ID. A source is mine when it lists one
 * of my computers or Connect marks it as mine; never by its account label, which may be stale or
 * shared.
 */
export function portShares(
  network: NetworkSnapshot,
  machines: readonly OwnMachine[],
): Map<string, PortShare> {
  const own = ownComputers(machines);
  const ownIds = new Set(own.map((machine) => machine.id));
  const sources = new Map<string, string>();
  for (const s of network.selectors) {
    if (s.type !== "role" && s.type !== "user" && s.type !== "group") continue;
    const members = new Set(s.members);
    const matching = own.filter((machine) => members.has(machine.id));
    if (!matching.length && !s.mine) continue;
    const via =
      s.type === "user" ? "直接分享" : `${s.type === "role" ? "角色" : "機器群組"} · ${s.label}`;
    sources.set(
      s.id,
      !matching.length || matching.length === own.length
        ? via
        : `${via}（${matching.map((machine) => machine.name).join("、")}）`,
    );
  }
  const nodes = new Map(network.nodes.map((node) => [node.id, node]));
  const shares = new Map<string, PortShare>();
  for (const grant of network.grants) {
    const node = nodes.get(grant.to);
    const source = sources.get(grant.selector);
    if (!node || !source || ownIds.has(node.id)) continue;
    const share = shares.get(node.id) ?? { node, rules: [] };
    share.rules.push({ source, ports: grant.ports, ssh: grant.ssh });
    shares.set(node.id, share);
  }
  return shares;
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

/** 「SSH、使用服務、連接埠 8080」: everything I can use there, each thing once. */
export function accessWords({ machine, share }: Pick<SharedMachine, "machine" | "share">): string {
  const permissions = machine?.permissions ?? [];
  const rules = share?.rules ?? [];
  const words = new Set<string>();
  if (permissions.includes("SSH") || rules.some((rule) => sshRule(rule) === "open"))
    words.add("SSH");
  if (permissions.includes("FORWARD")) words.add(grantWordsFor(["FORWARD"]));
  if (rules.some((rule) => rule.ports === "all")) words.add(portWords("all"));
  else {
    const ranges = rules.flatMap((rule) => (rule.ports === "all" ? [] : rule.ports));
    const seen = new Set<string>();
    const once = ranges.filter((range) => {
      const key = `${range.proto}/${range.from}/${range.to}`;
      return !seen.has(key) && seen.add(key);
    });
    if (once.length) words.add(portWords(once));
  }
  const list = [...words].join("、");
  // A space only before a Latin word: 「可用 SSH」, 「可用連接埠 8080」.
  if (list) return `可用${/^[A-Z]/.test(list) ? " " : ""}${list}`;
  return machine?.canSign ? "可管理" : "可查看狀態";
}

/** 分享給我: whose it is, what you may do, and until when. */
export function sharedDetail(row: Pick<SharedMachine, "kind" | "owner" | "machine" | "share">) {
  const { machine } = row;
  return [
    row.kind === "LAB" ? "實驗室" : row.owner,
    accessWords(row),
    machine?.canSign ? "你是簽署者" : null,
    machine?.myGrantExpiresAt ? left(machine.myGrantExpiresAt) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The rows a toolbar state shows, in its order. Search also matches the address, ports and source. */
export function filterShared(rows: readonly SharedMachine[], query: MachineQuery): SharedMachine[] {
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const byName = (a: SharedMachine, b: SharedMachine) => a.name.localeCompare(b.name);
  return rows
    .filter((row) => {
      if (query.kind !== "all" && row.kind !== query.kind) return false;
      if (query.state !== "all" && row.online !== (query.state === "online")) return false;
      const text = [
        row.name,
        row.os,
        row.machine?.hostname,
        row.share?.node.address,
        sharedDetail(row),
        ...(row.share?.rules ?? []).flatMap((rule) => [rule.source, portLabel(rule.ports)]),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort(
      (a, b) =>
        (query.sort !== "name" && Number(b.online) - Number(a.online)) ||
        (query.sort === "seen" && !a.online && b.lastSeen - a.lastSeen) ||
        byName(a, b),
    );
}
