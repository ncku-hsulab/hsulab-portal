import type { MachineDetail } from "../api/types";
import type { MeshState } from "../machines/mesh-read";
import { terminalAccounts } from "../machines/mesh-rules";
import { effectivePolicy } from "../machines/reductions";
import { sshPeople } from "../machines/ssh-people";
import type { MeshGrant, MeshRange } from "../signing/mesh";
import type { NetworkSnapshot } from "./model";

/*
 * 檢查存取: whether one person reaches one service of one machine. A port is answered from the
 * network Connect lists: it has resolved every rule to the computers it lets in, roles and groups
 * included, for lab and personal machines alike. Who sees that a rule exists does not see when it
 * ends; that is in the signed rules, which only a lab machine's administrators read. What cannot be
 * known is `null`, never a guess. Pure, for tests.
 */

export type Through = {
  /** 「直接分享」, 「角色 · 成員」. */
  source: string;
  /** The person's computers it lets in. */
  from: string[];
  /** Its end; null is none, undefined is not known here. */
  end?: string | null;
};
export type Answer =
  | { can: true; through: Through[] }
  | { can: false; why: "closed" | "computer" | "share" | "login" }
  | null;

export type Person = { id: string; username: string };

const covers = (ports: "all" | readonly MeshRange[], range: MeshRange) =>
  ports === "all" ||
  ports.some((r) => r.proto === range.proto && r.from <= range.from && r.to >= range.to);

const sourceWords = (type: string, label: string) =>
  type === "owner-machines"
    ? "擁有者的機器"
    : type === "user"
      ? "直接分享"
      : `${type === "role" ? "角色" : "機器群組"} · ${label}`;

export function checkPort({
  network,
  person,
  machineId,
  range,
  rules,
  roleNames,
}: {
  network: NetworkSnapshot;
  person: Person;
  machineId: string;
  range: MeshRange;
  /** The signed rules, when this administrator reads them. */
  rules: readonly MeshGrant[] | null;
  /** Role names by ID: the network names a role, the rules give its ID. */
  roleNames: ReadonlyMap<string, string>;
}): Answer {
  const machine = network.nodes.find((node) => node.id === machineId);
  if (!machine?.address) return { can: false, why: "closed" };
  const computers = new Map(
    network.nodes
      .filter(
        (node) =>
          node.kind === "PERSONAL" &&
          node.owner === person.username &&
          node.address !== null &&
          node.id !== machineId,
      )
      .map((node) => [node.id, node.name]),
  );
  if (!computers.size) return { can: false, why: "computer" };
  const sources = new Map(network.selectors.map((source) => [source.id, source]));
  const through: Through[] = [];
  for (const grant of network.grants) {
    const source = sources.get(grant.selector);
    if (grant.to !== machineId || !source || !covers(grant.ports, range)) continue;
    if (source.type === "gateway" || source.type === "web-terminal") continue;
    const from = source.members.flatMap((id) => computers.get(id) ?? []);
    if (!from.length) continue;
    const words = sourceWords(source.type, source.label);
    const same = through.find((item) => item.source === words);
    if (same) {
      same.from = [...new Set([...same.from, ...from])];
      continue;
    }
    through.push({ source: words, from, end: endOf(source, person, range, rules, roleNames) });
  }
  return through.length ? { can: true, through } : { can: false, why: "share" };
}

/** When the rules behind one source stop: the latest end, since any one of them is enough. */
function endOf(
  source: NetworkSnapshot["selectors"][number],
  person: Person,
  range: MeshRange,
  rules: readonly MeshGrant[] | null,
  roleNames: ReadonlyMap<string, string>,
): string | null | undefined {
  if (source.type === "owner-machines") return null;
  if (!rules || source.type === "group") return undefined;
  const ends = rules
    .filter(
      ({ grantee, ports }) =>
        covers(ports, range) &&
        (source.type === "user"
          ? grantee.type === "user" && grantee.id === person.id
          : grantee.type === "role" && roleNames.get(grantee.id) === source.label),
    )
    // A rule for one computer has an end of its own, which is not the share's.
    .map((rule) => (rule.deviceKey ? undefined : (rule.expiresAt ?? null)));
  if (!ends.length || ends.includes(undefined)) return undefined;
  if (ends.includes(null)) return null;
  return (ends as string[]).sort().at(-1);
}

/**
 * Whether the person opens the web terminal: a login the machine policy gives them, as an account
 * the machine lets into the terminal. Only for a machine whose rules are read. `admin`: whether
 * they are a Portal administrator, null while unknown.
 */
export function checkLogin({
  machine,
  mesh,
  person,
  admin,
  now = Date.now(),
}: {
  machine: MachineDetail;
  mesh: Pick<MeshState, "grants" | "joined" | "renewed"> | null;
  person: Person;
  admin: boolean | null;
  now?: number;
}): Answer {
  if (!mesh) return null;
  const effective = effectivePolicy(machine);
  if (!mesh.joined || mesh.renewed || !effective.sshEnabled || !effective.portalCert)
    return { can: false, why: "closed" };
  const terminal = terminalAccounts(mesh.grants);
  const through: Through[] = [];
  const login = sshPeople(machine, effective, now).find((item) => item.userId === person.id);
  if (login?.accounts.some((account) => terminal.includes(account))) {
    const ends = machine.grants
      .filter(
        (grant) =>
          grant.grantee.type === "user" &&
          grant.grantee.id === person.id &&
          grant.permissions.includes("SSH") &&
          !grant.revokedAt &&
          !grant.deviceKeyId &&
          (!grant.expiresAt || Date.parse(grant.expiresAt) > now),
      )
      .map((grant) => grant.expiresAt);
    // A share for one computer gives no login (hsulabd), so without another there is none.
    if (login.signer || ends.length)
      through.push({
        source: login.signer ? "簽署者" : "直接分享",
        from: [],
        end: login.signer || ends.includes(null) ? null : (ends as string[]).sort().at(-1),
      });
  }
  if (effective.adminsAccounts.some((account) => terminal.includes(account))) {
    if (admin) through.push({ source: "Portal 管理員", from: [], end: null });
    else if (admin === null && !through.length) return null;
  }
  return through.length ? { can: true, through } : { can: false, why: "login" };
}
