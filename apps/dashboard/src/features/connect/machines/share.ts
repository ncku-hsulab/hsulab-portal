import { isObject, type Json, type JsonObject } from "@/lib/connect-jcs";
import type { Grantee, Service } from "../api/types";
import { policyTime, type PolicyChange } from "../signing/document";
import { permitsSSH, type MeshGrant, type MeshPorts, type MeshRange } from "../signing/mesh";
import { withTerminal, type AccessEdit } from "./access-sign";
import { rangesOf, type AccessRow } from "./access-model";
import { newGrant, sourceKey, terminalAccounts, withAccounts } from "./mesh-rules";

/*
 * What a share is, and what it means in the two signed documents. One person or role has one grant,
 * with the same ID and end in both, so it can be stopped without a signature.
 */

export type Share = {
  who: Grantee;
  name: string;
  /** 所有服務, the ones added later included once the owner signs again. */
  every: boolean;
  services: string[];
  /** Ports apart from the services'. */
  extra: MeshPorts;
  /** The local accounts for SSH; empty is no SSH. */
  accounts: string[];
  expiresAt: string | null;
};

/** What a row gives now, to edit it or to finish what is missing. Never longer than it lasts. */
export function shareOf(row: AccessRow): Share {
  const shared = [...row.grants, ...row.mesh.filter((grant) => !grant.deviceKey)];
  const ends = shared.flatMap((part) => (part.expiresAt ? [Date.parse(part.expiresAt)] : []));
  return {
    who: row.who,
    name: row.name,
    every: row.every,
    services: row.services,
    extra: row.extra,
    accounts: row.accounts,
    expiresAt: ends.length ? policyTime(new Date(Math.min(...ends))) : null,
  };
}

const list = (value: Json | undefined) => (Array.isArray(value) ? value.filter(isObject) : []);
const isFor = (grant: JsonObject, who: Grantee) =>
  isObject(grant.grantee) && grant.grantee.type === who.type && grant.grantee.id === who.id;
/** What a HsuLab login needs on the machine, where it is still off. */
function sshOn(policy: JsonObject): PolicyChange[] {
  const ssh = isObject(policy.ssh) ? policy.ssh : {};
  return [
    ...(ssh.enabled === true ? [] : [{ kind: "set-ssh", enabled: true } as const]),
    ...(ssh.portalCert === true ? [] : [{ kind: "set-portal-cert", enabled: true } as const]),
  ];
}

const order = (a: MeshRange, b: MeshRange) =>
  a.proto.localeCompare(b.proto) || a.from - b.from || a.to - b.to;
/** The same ports keep their written order, so an unchanged rule is not signed again. */
function written(ports: MeshPorts, before: MeshPorts | undefined): MeshPorts {
  if (ports === "all") return ports;
  const unique = ports.filter(
    (range, index) => ports.findIndex((other) => order(range, other) === 0) === index,
  );
  if (!before || before === "all" || before.length !== unique.length) return unique;
  const [a, b] = [[...unique].sort(order), [...before].sort(order)];
  return a.every((range, index) => order(range, b[index]!) === 0) ? before : unique;
}

function sharePorts(share: Share, services: readonly Service[]): MeshPorts {
  if (share.extra === "all") return "all";
  const chosen = services.filter((service) => share.every || share.services.includes(service.name));
  return [
    // Port 22 opens only with SSH, never because a service was declared on it.
    ...chosen.map(rangesOf).filter((range) => !permitsSSH([range])),
    ...share.extra,
    ...(share.accounts.length ? [{ proto: "TCP" as const, from: 22, to: 22 }] : []),
  ];
}

/**
 * The share as both documents write it. `turnOn`: SSH and the HsuLab certificates are turned on in
 * the same version. `renew`: under a new ID, when the old one may not be used again (it was removed
 * once) or lapsed after 30 idle days.
 */
export function shareEdit(
  share: Share,
  { turnOn = false, renew = false }: { turnOn?: boolean; renew?: boolean } = {},
): AccessEdit {
  const fresh = crypto.randomUUID();
  const startsAt = policyTime(new Date());
  const { who } = share;
  const key = `${who.type}/${who.id}`;
  // What one approved request gave one computer is its own, and stays.
  const mine = (policy: JsonObject) =>
    list(policy.grants).filter((grant) => isFor(grant, who) && !grant.deviceKey);
  const ruled = (mesh: readonly MeshGrant[]) =>
    mesh.filter((grant) => sourceKey(grant.grantee) === key && !grant.deviceKey);
  const idOf = (policy: JsonObject, mesh: readonly MeshGrant[]) =>
    renew ? fresh : ((String(mine(policy)[0]?.id ?? "") || ruled(mesh)[0]?.id) ?? fresh);
  // Connect's list of shares does not say which chain a person's share names; the documents do.
  const granteeIn = (policy: JsonObject, mesh: readonly MeshGrant[]): Grantee => {
    if (who.type === "role") return { type: "role", id: who.id };
    const named = [...mine(policy), ...ruled(mesh)].map((grant) => grant.grantee as Grantee);
    return {
      type: "user",
      id: who.id,
      chainRootKeyId:
        who.chainRootKeyId ?? named.find((item) => item.chainRootKeyId)?.chainRootKeyId,
    };
  };

  return {
    grantId: fresh,
    names: new Map([[key, share.name]]),
    policy({ policy, mesh }) {
      const id = idOf(policy, mesh);
      const changes: PolicyChange[] = share.accounts.length && turnOn ? sshOn(policy) : [];
      changes.push({
        kind: "set-grant",
        grant: {
          id,
          grantee: granteeIn(policy, mesh),
          permissions: [
            "VIEW",
            ...(share.every ? (["FORWARD"] as const) : []),
            ...(share.accounts.length ? (["SSH"] as const) : []),
          ],
          sshAccounts: share.accounts,
          expiresAt: share.expiresAt ?? undefined,
        },
        replaces: mine(policy)
          .map((grant) => String(grant.id))
          .filter((other) => other !== id),
      });
      return changes;
    },
    mesh({ policy, mesh }) {
      const id = idOf(policy, mesh);
      const old = ruled(mesh);
      const same = old.find((grant) => grant.id === id);
      const services = list(policy.services) as unknown as Service[];
      const rule: MeshGrant = withAccounts(
        {
          ...(same ?? { id, startsAt, idleExpiry: 30 }),
          grantee: granteeIn(policy, mesh) as MeshGrant["grantee"],
          ports: written(sharePorts(share, services), same?.ports),
        },
        share.accounts,
      );
      if (share.expiresAt) rule.expiresAt = share.expiresAt;
      else delete rule.expiresAt;
      const at = mesh.findIndex((grant) => old.includes(grant));
      const next = mesh.filter((grant) => !old.includes(grant));
      next.splice(at < 0 ? next.length : at, 0, rule);
      return allowAccounts(next, share.accounts);
    },
  };
}

/** The web terminal also takes these accounts; the ones it has stay. */
const allowAccounts = (grants: MeshGrant[], accounts: readonly string[]) => {
  const now = terminalAccounts(grants);
  return accounts.every((account) => now.includes(account))
    ? grants
    : withTerminal(grants, [...now, ...accounts]);
};

/** Everything the Mesh rules still give one person or role, gone: what an unsigned stop cannot do. */
export const stopEdit = (key: string, name: string): AccessEdit => ({
  names: new Map([[key, name]]),
  mesh: ({ mesh }) => mesh.filter((grant) => sourceKey(grant.grantee) !== key),
});

/**
 * The accounts one person logs in as, in both documents: the web terminal takes them, a shared
 * person's rule names them, and the owner's other machines too where they may log in already.
 * A machine that has not joined the Mesh keeps that for its own step, and an account the terminal
 * cannot take (HsuLab logins are off, a lab machine's other signer) is still the person's login.
 */
export const loginEdit = (
  userId: string,
  accounts: string[],
  { join = false }: { join?: boolean } = {},
): AccessEdit => ({
  policy: () => [{ kind: "set-ssh-account", userId, accounts }],
  mesh({ machine, mesh, joined, eligible }) {
    if (!joined && !join) return null;
    const next = mesh.map((grant) => {
      const { grantee, sshAccounts, deviceKey } = grant;
      const theirs =
        (grantee.type === "user" && grantee.id === userId && !deviceKey) ||
        (grantee.type === "owner-machines" && machine.ownerUserId === userId);
      return theirs && sshAccounts?.length ? { ...grant, sshAccounts: accounts } : grant;
    });
    return allowAccounts(
      next,
      accounts.filter((account) => eligible.includes(account)),
    );
  },
});

/**
 * Lets someone open the terminal as the login they have, with whatever that still needs turned on.
 * `given`: the accounts are an administrator's, set for the machine; otherwise they are written as
 * the person's own first, since the terminal takes no same-name default.
 */
export const myTerminalEdit = (
  userId: string,
  accounts: string[],
  { given }: { given: boolean },
): AccessEdit => {
  const login = loginEdit(userId, accounts, { join: true });
  return {
    policy: (docs) => [...sshOn(docs.policy), ...(given ? [] : login.policy!(docs))],
    mesh: (docs) => allowAccounts(given ? docs.mesh : login.mesh!(docs)!, accounts),
  };
};

/** The web terminal takes these accounts too, or no longer. */
export const terminalEdit = (accounts: readonly string[], allow = true): AccessEdit => ({
  mesh: ({ mesh }) =>
    allow
      ? allowAccounts(mesh, accounts)
      : withTerminal(
          mesh,
          terminalAccounts(mesh).filter((account) => !accounts.includes(account)),
        ),
});

/**
 * SSH from the owner's other machines as this account. A rule that does not open port 22 yet gets
 * just that port; what it opened before stays.
 */
export const ownerSshEdit = (account: string): AccessEdit => ({
  mesh({ mesh }) {
    const rule = mesh.find((grant) => grant.grantee.type === "owner-machines");
    const ssh = { proto: "TCP" as const, from: 22, to: 22 };
    if (!rule)
      return [
        ...mesh,
        { ...newGrant({ type: "owner-machines" }), ports: [ssh], sshAccounts: [account] },
      ];
    const accounts = [...new Set([...(rule.sshAccounts ?? []), account])];
    const ports: MeshPorts =
      rule.ports === "all" || permitsSSH(rule.ports) ? rule.ports : [...rule.ports, ssh];
    return mesh.map((grant) =>
      grant === rule ? { ...withAccounts(rule, accounts), ports } : grant,
    );
  },
});

/** The Mesh rules as they are: joins a machine, or confirms them again after its data changed. */
export const joinEdit: AccessEdit = { mesh: ({ mesh }) => mesh };

/** One rule of its own (我的其他機器, a machine group), written or removed. */
export const ruleEdit = (
  rule: MeshGrant,
  { remove = false, name }: { remove?: boolean; name?: string } = {},
): AccessEdit => ({
  names: name ? new Map([[sourceKey(rule.grantee), name]]) : undefined,
  mesh({ mesh }) {
    const key = sourceKey(rule.grantee);
    if (remove) return mesh.filter((grant) => sourceKey(grant.grantee) !== key);
    return mesh.some((grant) => sourceKey(grant.grantee) === key)
      ? mesh.map((grant) =>
          sourceKey(grant.grantee) === key
            ? { ...rule, id: grant.id, startsAt: grant.startsAt }
            : grant,
        )
      : [...mesh, rule];
  },
});
