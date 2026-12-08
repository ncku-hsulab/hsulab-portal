import type { MachineDetail } from "../api/types";
import { isAccountName } from "../lib/format";
import type { Effective } from "./reductions";

/** One person who may log in with a HsuLab certificate, and the local accounts they get. */
export type SshPerson = {
  userId: string;
  /** Their Portal username: the same-name local account; "" when unknown. */
  username: string;
  /** The owner or a co-signer (their mapping is not limited by a grant). */
  signer: boolean;
  owner: boolean;
  /** The accounts hsulabd will let them log in as, reductions folded in. Empty: none. */
  accounts: string[];
  /** No mapping: the account is the same-name default. */
  implicit: boolean;
  /** Accounts hsulabd reported missing on the machine (sshd.accounts). */
  missing: string[];
  /** Whether the first account is on the machine, from hsulabd's report; null without one. */
  presence: AccountPresence | null;
  /**
   * No account because their HsuLab username is a system or reserved account on the machine
   * (never the same-name default): the name, else "".
   */
  system: string;
};

/**
 * 已找到 / 找不到 / 未回報: what hsulabd's last report (`sshd.accounts`) says about one local
 * account. 未回報 when there is no report yet, or the daemon is too old to list accounts.
 */
export type AccountPresence = "found" | "missing" | "unreported";

export function accountPresence(
  machine: Pick<MachineDetail, "sshd">,
  account: string,
): AccountPresence {
  const reported = machine.sshd?.accounts.find((entry) => entry.username === account);
  if (!reported) return "unreported";
  return reported.exists ? "found" : "missing";
}

/**
 * Whether a local account exists on the machine, or null when nothing says. hsulabd's answer for a name it
 * checked (`sshd.accounts`) is authoritative: a mapped system account such as root is checked there, not in the
 * login list. Otherwise the login list (ordinary accounts only) answers for a name it could have listed.
 */
export function localAccountExists(
  machine: Pick<MachineDetail, "sshd">,
  account: string,
): boolean | null {
  const sshd = machine.sshd;
  const entry = sshd?.accounts.find((item) => item.username === account);
  if (entry) return entry.exists;
  if (sshd?.loginAccounts) return sshd.loginAccounts.includes(account);
  return null;
}

/**
 * Names never used as the same-name default, beyond what the machine marks `system`. Connect and
 * hsulabd decide; this only keeps the page from promising a default they refuse.
 */
const RESERVED = new Set(["root", "daemon", "bin", "sys", "nobody", "admin"]);

const live = (grant: MachineDetail["grants"][number], now: number) =>
  !grant.revokedAt && (!grant.expiresAt || Date.parse(grant.expiresAt) > now);

/**
 * Who may SSH in with a HsuLab certificate, the way hsulabd decides it (daemon/sshd BuildIndex):
 * signers get their `accountMap` accounts; a user with an SSH grant gets the accounts both the
 * map and the grant name; without a mapping, the same-name account (Connect `sshLogin`
 * `sameNameDefault`). Roles are not listed:
 * certificate logins are per person. Owner first.
 */
export function sshPeople(
  machine: MachineDetail,
  effective: Pick<Effective, "accountMap"> & Partial<Pick<Effective, "reductions">>,
  now = Date.now(),
): SshPerson[] {
  const reported = new Map((machine.sshd?.accounts ?? []).map((a) => [a.username, a]));
  const removed = new Set(
    (effective.reductions ?? [])
      .filter((reduction) => reduction.kind === "remove_grantee_account")
      .map((reduction) => reduction.target),
  );
  const mapped = (userId: string) => [
    ...new Set(
      effective.accountMap
        .filter((entry) => entry.grantee.type === "user" && entry.grantee.id === userId)
        .flatMap((entry) => entry.accounts),
    ),
  ];
  const people = new Map<string, SshPerson>();
  /** A grantee's grant accounts: the same-name default applies only when the grant names it. */
  const granted = new Map<string, string[]>();
  for (const signer of machine.policy?.signers ?? []) {
    const owner = signer.userId === machine.ownerUserId;
    people.set(signer.userId, {
      userId: signer.userId,
      username: signer.username || (owner ? (machine.ownerUsername ?? "") : ""),
      signer: true,
      owner,
      accounts: mapped(signer.userId),
      implicit: false,
      missing: [],
      presence: null,
      system: "",
    });
  }
  for (const grant of machine.grants) {
    if (grant.grantee.type !== "user" || !grant.permissions.includes("SSH") || !live(grant, now))
      continue;
    const id = grant.grantee.id;
    const known = people.get(id);
    if (known?.signer) {
      known.username ||= grant.granteeUsername ?? "";
      continue;
    }
    const allowed = mapped(id).filter((account) => grant.sshAccounts.includes(account));
    people.set(id, {
      userId: id,
      username: known?.username || grant.granteeUsername || "",
      signer: false,
      owner: false,
      accounts: [...new Set([...(known?.accounts ?? []), ...allowed])],
      implicit: false,
      missing: [],
      presence: null,
      system: "",
    });
    granted.set(id, [...(granted.get(id) ?? []), ...grant.sshAccounts]);
  }
  // Without a mapping, a person logs in as the account named like their HsuLab username, unless
  // the name is reserved or not a valid account, a removal blocks it, or their grant names others.
  for (const person of people.values()) {
    const name = person.username;
    if (person.accounts.length || !isAccountName(name) || name.startsWith("_")) continue;
    if (RESERVED.has(name) || reported.get(name)?.system) {
      person.system = name;
      continue;
    }
    if (removed.has(`${person.userId}:${name}`)) continue;
    const grant = granted.get(person.userId);
    if (grant && !grant.includes(name)) continue;
    person.accounts = [name];
    person.implicit = true;
  }
  for (const person of people.values()) {
    person.missing = person.accounts.filter((name) => reported.get(name)?.exists === false);
    person.presence = person.accounts[0] ? accountPresence(machine, person.accounts[0]) : null;
  }
  return [...people.values()].sort((a, b) => Number(b.owner) - Number(a.owner));
}

/**
 * The local accounts the sheet offers for one person, same-name account first even when the machine does not
 * have it (missing). With hsulabd's login list the offer is that list; an older daemon (no list) keeps the earlier
 * choices: the same-name account, the mapped accounts and the ones HsuLab created (`known`).
 */
export function accountChoices(
  machine: Pick<MachineDetail, "sshd">,
  person: Pick<SshPerson, "accounts" | "system" | "missing"> | null,
  same: string,
  known: readonly string[],
): { name: string; missing: boolean }[] {
  const logins = machine.sshd?.loginAccounts ?? null;
  // The daemon's per-account report decides when it has one; otherwise the person's own facts.
  const missing = (name: string) => {
    const exists = localAccountExists(machine, name);
    return exists === null ? Boolean(person?.missing.includes(name)) : exists === false;
  };
  const names = [
    ...new Set([same, ...(person?.accounts ?? []), ...(logins ?? []), ...known].filter(Boolean)),
  ].filter((name) => name !== person?.system);
  return names.map((name) => ({ name, missing: missing(name) }));
}

/** Something on the machine that keeps SSH from working: what happened, and where to fix it. */
export type SshdProblem = { title: string; fix: string };

/**
 * What keeps SSH from working on the machine, from hsulabd's last report (`sshd`): OpenSSH not
 * listening, or no host keys to pin. Empty when fine or not reported yet.
 */
export function sshdProblems(machine: Pick<MachineDetail, "sshd" | "os">): SshdProblem[] {
  const sshd = machine.sshd;
  if (!sshd) return [];
  const os = (machine.os ?? "").toLowerCase();
  if (!sshd.listening)
    return [
      /mac|darwin/.test(os)
        ? { title: "遠端登入沒有開啟", fix: "系統設定 › 一般 › 共享 › 遠端登入" }
        : /windows/.test(os)
          ? { title: "OpenSSH 伺服器沒有執行", fix: "服務 › OpenSSH SSH Server › 啟動" }
          : { title: "sshd 沒有執行", fix: "在機器上啟動 OpenSSH 伺服器" },
    ];
  if (!sshd.hostKeys)
    return [{ title: "沒有 SSH 主機金鑰", fix: "在機器上執行 sudo ssh-keygen -A" }];
  return [];
}
