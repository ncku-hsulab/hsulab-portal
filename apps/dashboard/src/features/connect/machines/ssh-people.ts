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
};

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
    });
    granted.set(id, [...(granted.get(id) ?? []), ...grant.sshAccounts]);
  }
  // Without a mapping, a person logs in as the account named like their HsuLab username, unless
  // the name is reserved or not a valid account, a removal blocks it, or their grant names others.
  for (const person of people.values()) {
    const name = person.username;
    if (person.accounts.length || !isAccountName(name) || name.startsWith("_")) continue;
    if (RESERVED.has(name) || reported.get(name)?.system) continue;
    if (removed.has(`${person.userId}:${name}`)) continue;
    const grant = granted.get(person.userId);
    if (grant && !grant.includes(name)) continue;
    person.accounts = [name];
    person.implicit = true;
  }
  for (const person of people.values())
    person.missing = person.accounts.filter((name) => reported.get(name)?.exists === false);
  return [...people.values()].sort((a, b) => Number(b.owner) - Number(a.owner));
}

/**
 * What keeps SSH from working on the machine, from hsulabd's last report (`sshd`): OpenSSH not
 * listening, or no host keys to pin. Empty when fine or not reported yet.
 */
export function sshdProblems(machine: Pick<MachineDetail, "sshd" | "os">): string[] {
  const sshd = machine.sshd;
  if (!sshd) return [];
  const os = (machine.os ?? "").toLowerCase();
  const out: string[] = [];
  if (!sshd.listening)
    out.push(
      /mac|darwin/.test(os)
        ? "這台 Mac 的「遠端登入」沒有開啟：系統設定 › 一般 › 共享 › 遠端登入"
        : /windows/.test(os)
          ? "OpenSSH 伺服器沒有在執行"
          : "sshd 沒有在執行",
    );
  else if (!sshd.hostKeys) out.push("機器沒有 SSH 主機金鑰，hsulab ssh 無法確認連到的是這台機器");
  return out;
}
