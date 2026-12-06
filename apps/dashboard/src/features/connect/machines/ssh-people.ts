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
};

/** Names never used as the same-name default (Connect and hsulabd refuse them too). */
const RESERVED = new Set(["root", "daemon", "bin", "sys", "nobody", "admin"]);

const live = (grant: MachineDetail["grants"][number], now: number) =>
  !grant.revokedAt && (!grant.expiresAt || Date.parse(grant.expiresAt) > now);

/**
 * Who may SSH in with a HsuLab certificate, the way hsulabd decides it (daemon/sshd BuildIndex):
 * signers get their `accountMap` accounts; a user with an SSH grant gets the accounts both the
 * map and the grant name; without a mapping, the same-name account. Roles are not listed:
 * certificate logins are per person. Owner first.
 */
export function sshPeople(
  machine: MachineDetail,
  effective: Pick<Effective, "accountMap"> & Partial<Pick<Effective, "reductions">>,
  now = Date.now(),
): SshPerson[] {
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
    });
    granted.set(id, [...(granted.get(id) ?? []), ...grant.sshAccounts]);
  }
  // Without a mapping, a person logs in as the account named like their HsuLab username, unless
  // the name is reserved or not a valid account, a removal blocks it, or their grant names others.
  for (const person of people.values()) {
    const name = person.username;
    if (person.accounts.length || !isAccountName(name) || RESERVED.has(name)) continue;
    if (removed.has(`${person.userId}:${name}`)) continue;
    const grant = granted.get(person.userId);
    if (grant && !grant.includes(name)) continue;
    person.accounts = [name];
    person.implicit = true;
  }
  return [...people.values()].sort((a, b) => Number(b.owner) - Number(a.owner));
}
