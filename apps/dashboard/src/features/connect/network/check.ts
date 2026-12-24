import type { MachineDetail } from "../api/types";
import { maybeIdle } from "../machines/access-model";
import type { MeshState } from "../machines/mesh-read";
import { terminalAccounts } from "../machines/mesh-rules";
import { effectivePolicy } from "../machines/reductions";
import { localAccountExists, sshdProblems, sshPeople } from "../machines/ssh-people";
import type { MeshGrant, MeshRange } from "../signing/mesh";
import { sshRule, type NetworkSnapshot } from "./model";

/*
 * 檢查存取: whether one person reaches one service of one machine. 「可以」 is said only when the
 * machine would let them in as far as Portal can know; whatever it alone knows, or this
 * administrator may not read, is named instead.
 *
 * - A port: Connect resolved every rule to the computers it lets in, roles, groups and signing
 *   chains included. When a rule was last used, only the machine knows: after 30 idle days it
 *   refuses, while the network goes on listing it.
 * - TCP 22 is never a port: hsulabd hands it to SSH, which asks for a login (mesh/filter.go).
 * - A login: the accounts are the machine policy's (sshd/index.go), and the way in is the web
 *   terminal, or for the owner another computer of theirs (mesh/ssh_owner.go).
 *
 * Pure, for tests.
 */

export type Through = {
  /** 「直接分享」, 「角色 · 成員」. */
  source: string;
  /** The person's computers it lets in; none for the web terminal. */
  from: string[];
  /** Its end; null is none, undefined is not known here. */
  end?: string | null;
  /** It may have stopped after 30 idle days: true, false, or undefined when its rule is not read. */
  idle?: boolean;
};
export type Refusal =
  | "closed" // the machine takes no connection, or no login, from anyone
  | "computer" // no computer of theirs joined Connect
  | "share"
  | "login"
  | "chain" // they have no signing chain
  | "identity" // the share names a chain they replaced
  | "account" // the account is not on the machine
  | "sshd"; // OpenSSH on the machine is not running
export type Unknown =
  | "idle" // the rule is old enough to have stopped
  | "rules" // whether it is, only who reads the rules can see
  | "accounts" // which accounts the terminal takes, likewise
  | "admin" // who is an administrator could not be read
  | "chain"; // the share does not say which chain it names
export type Answer =
  | { can: true; through: Through[] }
  | { can: false; why: Refusal }
  | { can: "unknown"; why: Unknown; through: Through[] };

export type Person = {
  id: string;
  username: string;
  /** Their signing chain now; none before they turned signing on. */
  root?: string;
};
type Rules = Pick<MeshState, "grants" | "joined" | "renewed">;

export type Question = {
  network: NetworkSnapshot;
  machine: MachineDetail;
  person: Person;
  /** The port, or the login. */
  what: MeshRange | "ssh";
  /** The signed rules, when this administrator reads them. */
  mesh: Rules | null;
  /** Role names by ID: the network names a role, the rules give its ID. */
  roleNames: ReadonlyMap<string, string>;
  /** Whether they are a Portal administrator; null while unknown. */
  admin: boolean | null;
  now?: number;
};

/** Whether the question is one of SSH, also when it was typed as a port. */
export const asksLogin = (what: Question["what"]) =>
  what === "ssh" || (what.proto === "TCP" && what.from <= 22 && what.to >= 22);

export const checkAccess = (question: Question): Answer =>
  asksLogin(question.what)
    ? checkLogin(question)
    : checkPort({ ...question, range: question.what as MeshRange });

const covers = (ports: "all" | readonly MeshRange[], range: MeshRange) =>
  ports === "all" ||
  ports.some((r) => r.proto === range.proto && r.from <= range.from && r.to >= range.to);

const sourceWords = (type: string, label: string) =>
  type === "owner-machines"
    ? "擁有者的機器"
    : type === "user"
      ? "直接分享"
      : `${type === "role" ? "角色" : "機器群組"} · ${label}`;

/** The person's other computers in the network, by ID. */
const computersOf = (network: NetworkSnapshot, person: Person, machineId: string) =>
  new Map(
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

const latest = (ends: readonly (string | null)[]) =>
  ends.includes(null) ? null : ([...(ends as string[])].sort().at(-1) ?? undefined);

function checkPort({
  network,
  machine: { id },
  person,
  range,
  mesh,
  roleNames,
  now = Date.now(),
}: Question & { range: MeshRange }): Answer {
  if (!network.nodes.find((node) => node.id === id)?.address) return { can: false, why: "closed" };
  const computers = computersOf(network, person, id);
  if (!computers.size) return { can: false, why: "computer" };
  const rules = mesh?.joined && !mesh.renewed ? mesh.grants : null;
  const sources = new Map(network.selectors.map((source) => [source.id, source]));
  const through: Through[] = [];
  for (const grant of network.grants) {
    const source = sources.get(grant.selector);
    if (grant.to !== id || !source || !covers(grant.ports, range)) continue;
    if (source.type === "gateway" || source.type === "web-terminal") continue;
    const from = source.members.flatMap((member) => computers.get(member) ?? []);
    if (!from.length) continue;
    const words = sourceWords(source.type, source.label);
    const same = through.find((item) => item.source === words);
    if (same) same.from = [...new Set([...same.from, ...from])];
    else
      through.push({
        source: words,
        from,
        ...(source.type === "owner-machines"
          ? { end: null, idle: false }
          : lifeOf(rules && behind(rules, source, person, range, roleNames), now)),
      });
  }
  if (!through.length) return { can: false, why: "share" };
  if (through.some((item) => item.idle === false)) return { can: true, through };
  return {
    can: "unknown",
    why: through.some((item) => item.idle === undefined) ? "rules" : "idle",
    through,
  };
}

/** The signed rules one source of the network stands for. */
function behind(
  rules: readonly MeshGrant[],
  source: NetworkSnapshot["selectors"][number],
  person: Person,
  range: MeshRange,
  roleNames: ReadonlyMap<string, string>,
) {
  const found = rules.filter(({ grantee, ports }) => {
    if (!covers(ports, range)) return false;
    if (source.type === "user")
      return (
        grantee.type === "user" &&
        grantee.id === person.id &&
        (!person.root || grantee.chainRootKeyId === person.root)
      );
    if (source.type === "role")
      return grantee.type === "role" && roleNames.get(grantee.id) === source.label;
    return grantee.type === "group";
  });
  // Which group a rule names is not said here: with two of them, neither is known to be this one.
  return source.type === "group" && found.length > 1 ? [] : found;
}

/** When it ends, and whether it may have stopped before that. Any one of its rules is enough. */
function lifeOf(rules: readonly MeshGrant[] | null, now: number): Pick<Through, "end" | "idle"> {
  if (!rules?.length) return {};
  // A rule for one computer says nothing of the others.
  const shared = rules.filter((rule) => !rule.deviceKey);
  if (!shared.length) return { idle: rules.some((rule) => maybeIdle(rule, now)) };
  const live = shared.filter((rule) => !maybeIdle(rule, now));
  return {
    end: latest((live.length ? live : shared).map((rule) => rule.expiresAt ?? null)),
    idle: !live.length,
  };
}

function checkLogin({ network, machine, person, mesh, admin, now = Date.now() }: Question): Answer {
  const no = (why: Refusal): Answer => ({ can: false, why });
  const unknown = (why: Unknown): Answer => ({ can: "unknown", why, through: [] });
  const effective = effectivePolicy(machine);
  if (
    !effective.sshEnabled ||
    !effective.portalCert ||
    machine.portalCertSupported === false ||
    (mesh && (!mesh.joined || mesh.renewed))
  )
    return no("closed");
  if (sshdProblems(machine).length) return no("sshd");
  // Every login is bound to a chain, an administrator's too.
  const { root } = person;
  if (!root) return no("chain");

  // What the machine policy gives them as they are now: the accounts mapped to this chain. An entry
  // for another one replaces the same-name default as well.
  const mapped = effective.accountMap.filter(
    ({ grantee }) => grantee.type === "user" && grantee.id === person.id,
  );
  const current = mapped.filter(({ grantee }) => grantee.chainRootKeyId === root);
  const replaced = mapped.length > 0 && !current.length;
  const signer = machine.policy?.signers.some(
    (item) => item.userId === person.id && item.chainRootKeyId === root,
  );
  const login = replaced
    ? undefined
    : sshPeople(machine, { ...effective, accountMap: current }, now).find(
        (item) => item.userId === person.id,
      );
  const shares = machine.grants.filter(
    (grant) =>
      grant.grantee.type === "user" &&
      grant.grantee.id === person.id &&
      grant.permissions.includes("SSH") &&
      !grant.revokedAt &&
      // hsulabd takes no login that is bound to a computer.
      !grant.deviceKeyId &&
      (!grant.expiresAt || Date.parse(grant.expiresAt) > now),
  );
  const names = (grant: (typeof shares)[number], account: string) =>
    !grant.sshAccounts.length || grant.sshAccounts.includes(account);
  const grants = shares.filter((grant) => login?.accounts.some((item) => names(grant, item)));
  /** Why each way that looked open is not, or is not known to be. The first is said. */
  const refused: Refusal[] = [];
  const open: Unknown[] = [];
  const through: Through[] = [];
  const onMachine = (accounts: readonly string[]) => {
    const there = accounts.filter(
      (account) =>
        (account !== "root" || machine.sshd?.rootLogin !== "refused") &&
        // 自動建立帳號 makes a missing one at the first login.
        (effective.sharedServer || localAccountExists(machine, account) !== false),
    );
    if (accounts.length && !there.length) refused.push("account");
    return there;
  };
  const terminal = mesh && terminalAccounts(mesh.grants);
  const viaTerminal = (accounts: readonly string[], way: Through) => {
    if (!accounts.length) return;
    if (!terminal) open.push("accounts");
    else if (accounts.some((account) => terminal.includes(account))) through.push(way);
  };

  const signs = login?.signer && signer;
  // A lab machine drops a signer who is no administrator any more.
  const asSigner = signs && (machine.kind !== "LAB" || admin === true);
  if (signs && machine.kind === "LAB" && admin === null) open.push("admin");
  if (login && (asSigner || grants.length)) {
    const accounts = onMachine(
      login.accounts.filter((item) => asSigner || grants.some((grant) => names(grant, item))),
    );
    // Connect's list does not say which chain a share names; its map entry or its rule does.
    const named = grants.map(
      (grant) =>
        mesh?.grants.find((rule) => rule.id === grant.id && rule.grantee.type === "user")
          ?.grantee as { chainRootKeyId?: string } | undefined,
    );
    if (!asSigner && !current.length && !named.some((who) => who?.chainRootKeyId === root)) {
      if (accounts.length)
        if (named.every((who) => who?.chainRootKeyId)) refused.push("identity");
        else open.push("chain");
    } else
      viaTerminal(accounts, {
        source: asSigner ? "簽署者" : "直接分享",
        from: [],
        end: asSigner ? null : latest(grants.map((grant) => grant.expiresAt)),
        idle: false,
      });
    // The owner also comes from their other computers, where a rule of theirs names an account.
    if (asSigner && login.owner && machine.kind === "PERSONAL") {
      const from = ownerComputers(network, machine.id, person);
      const rule = mesh?.grants.find(
        (item) =>
          item.grantee.type === "owner-machines" &&
          sshRule({ ports: item.ports, ssh: Boolean(item.sshAccounts?.length) }) === "open" &&
          item.sshAccounts!.some((account) => accounts.includes(account)),
      );
      if (from.length && rule)
        through.push({ source: "擁有者的機器", from, end: null, idle: false });
      else if (from.length && !mesh && accounts.length) open.push("accounts");
    }
  }
  const forAdmins = effective.adminsAccounts;
  if (forAdmins.length && admin !== false) {
    if (admin === null) open.push("admin");
    else
      viaTerminal(onMachine(forAdmins), {
        source: "Portal 管理員",
        from: [],
        end: null,
        idle: false,
      });
  }
  if (through.length) return { can: true, through };
  if (open.length) return unknown(open[0]!);
  if (
    (replaced && shares.length) ||
    (!signer && machine.policy?.signers.some((item) => item.userId === person.id))
  )
    return no("identity");
  return no(refused[0] ?? "login");
}

/** The owner's computers that a rule with accounts lets in, as the network resolved it. */
function ownerComputers(network: NetworkSnapshot, machineId: string, person: Person): string[] {
  const computers = computersOf(network, person, machineId);
  const sources = new Map(
    network.selectors
      .filter((source) => source.type === "owner-machines")
      .map((source) => [source.id, source.members]),
  );
  return [
    ...new Set(
      network.grants
        .filter((grant) => grant.to === machineId && sshRule(grant) === "open")
        .flatMap((grant) => sources.get(grant.selector) ?? [])
        .flatMap((id) => computers.get(id) ?? []),
    ),
  ];
}
