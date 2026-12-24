import { isObject, type Json, type JsonObject } from "@/lib/connect-jcs";
import type { Grantee, Permission, Service } from "../api/types";
import type { Declared } from "../services/declare";
import { policyTime, type PolicyChange } from "../signing/document";
import { permitsSSH, type MeshGrant, type MeshPorts, type MeshRange } from "../signing/mesh";
import { withTerminal, type AccessEdit } from "./access-sign";
import { boundPorts, rangesOf, type AccessRow } from "./access-model";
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
  /**
   * Services the machine does not have yet: declared in its policy by the same signing that shares
   * them. Stopping the share leaves them on the machine.
   */
  declare?: readonly Declared[];
  /** Ports apart from the services'. */
  extra: MeshPorts;
  /** The local accounts for SSH; empty is no SSH. */
  accounts: string[];
  expiresAt: string | null;
  /** Seconds from the signature, instead of `expiresAt`: counted on Connect's clock (`issuedAt`). */
  lasts?: number;
};

/** The end `seconds` after Connect's own clock at this draft, which this computer's may be ahead of. */
function endAfter({ issuedAt }: JsonObject, seconds: number) {
  const from = typeof issuedAt === "string" ? Date.parse(issuedAt) : Date.now();
  return policyTime(new Date(from + seconds * 1000));
}

/** An end set before, unless it passed while it waited for the signature. */
const stillAhead = ({ issuedAt }: JsonObject, end: string | null | undefined) =>
  end && Date.parse(end) > (typeof issuedAt === "string" ? Date.parse(issuedAt) : Date.now())
    ? end
    : null;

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

const samePort = (a: Declared) => (b: Declared) =>
  a.port === b.port && (a.protocol === "UDP") === (b.protocol === "UDP");
/**
 * What the machine policy still lacks of the share's new services. Once it is in, only the
 * connection is left to sign; a name someone else took since stops the signing (`add-service`).
 */
const undeclared = (share: Share, services: readonly Declared[]) =>
  (share.declare ?? []).filter((service) => !services.some(samePort(service)));

function sharePorts(share: Share, services: readonly Service[]): MeshPorts {
  if (share.extra === "all") return "all";
  const chosen = [
    ...services.filter((service) => share.every || share.services.includes(service.name)),
    ...(share.declare ?? []),
  ];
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
  // Set by the first draft and the same in both documents, also when planned again.
  let fixed: string | null = null;
  const endIn = (policy: JsonObject) =>
    share.lasts === undefined
      ? share.expiresAt
      : (fixed = stillAhead(policy, fixed) ?? endAfter(policy, share.lasts));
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
      for (const service of undeclared(share, list(policy.services) as unknown as Service[]))
        changes.push({ kind: "add-service", service: { ...service, publicRoute: false } });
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
          expiresAt: endIn(policy) ?? undefined,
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
      const end = endIn(policy);
      if (end) rule.expiresAt = end;
      else delete rule.expiresAt;
      const at = mesh.findIndex((grant) => old.includes(grant));
      const next = mesh.filter((grant) => !old.includes(grant));
      next.splice(at < 0 ? next.length : at, 0, rule);
      return allowAccounts(next, share.accounts);
    },
  };
}

/**
 * What Connect counts as the person's when it checks an answer: the machine policy's grants. A Mesh
 * rule alone (left from a change signed halfway) gives no account and no end to keep.
 */
export function heldBy(row: Pick<AccessRow, "grants"> | undefined) {
  const ends = (row?.grants ?? []).map((grant) => grant.expiresAt ?? null);
  const timed = ends.filter((end) => end !== null);
  return {
    accounts: [...new Set((row?.grants ?? []).flatMap((grant) => grant.sshAccounts))],
    end: !ends.length
      ? undefined
      : timed.length
        ? policyTime(new Date(Math.min(...timed.map((end) => Date.parse(end)))))
        : null,
  };
}

/** What one approved request gives one computer, as the machine policy writes it. */
export type BoundGrant = {
  id: string;
  grantee: Grantee;
  permissions: Permission[];
  sshAccounts: string[];
  /**
   * The computer's own key. A port opens only to a computer that joined Connect, which proves this
   * key; a key of the CLI on the same computer opens none (hsulab-connect-protocol pkg/authz).
   */
  deviceKey: string;
  expiresAt?: string;
};

/** The rules with those of these grants, same ID, computer and end; null when they need none. */
function withBound(
  { policy, mesh }: { policy: JsonObject; mesh: MeshGrant[] },
  ids: readonly string[],
  fresh?: BoundGrant,
): MeshGrant[] | null {
  const signed = list(policy.grants) as unknown as BoundGrant[];
  const grants =
    fresh && !signed.some((item) => item.id === fresh.id) ? [...signed, fresh] : signed;
  const services = list(policy.services) as unknown as Service[];
  let next: MeshGrant[] | null = null;
  for (const grant of grants) {
    if (!ids.includes(grant.id) || !grant.deviceKey) continue;
    const ports = boundPorts(grant, { grants, services, mesh });
    if (!ports.length) continue;
    const same = mesh.find((rule) => rule.id === grant.id);
    const rule: MeshGrant = {
      id: grant.id,
      grantee: grant.grantee as MeshGrant["grantee"],
      ports: written(ports, same?.ports),
      startsAt: same?.startsAt ?? policyTime(new Date()),
      idleExpiry: 30,
      deviceKey: grant.deviceKey,
      ...(grant.expiresAt && { expiresAt: grant.expiresAt }),
    };
    next = (next ?? mesh).filter((item) => item.id !== grant.id);
    next.splice(same ? mesh.indexOf(same) : next.length, 0, rule);
  }
  return next;
}

/**
 * Approves a request in both documents: a grant of its own beside the person's share, for one
 * computer. Once the machine policy has it, only what is left is signed. `durationSec` counts from
 * the first draft's `issuedAt`, Connect's own clock: Connect refuses an end later than its now plus
 * what was asked for, which this computer's clock may be ahead of.
 */
export const approveEdit = (
  asked: BoundGrant,
  names: { person: string; computer: string },
  durationSec: number | null = null,
): AccessEdit => {
  let fixed: BoundGrant | null = null;
  const grantIn = (policy: JsonObject) => {
    if (durationSec === null || stillAhead(policy, fixed?.expiresAt)) return fixed ?? asked;
    return (fixed = { ...asked, expiresAt: endAfter(policy, durationSec) });
  };
  return {
    grantId: asked.id,
    names: new Map([
      [`user/${asked.grantee.id}`, names.person],
      [`device/${asked.deviceKey}`, names.computer],
    ]),
    policy: ({ policy }) =>
      list(policy.grants).some((item) => item.id === asked.id)
        ? []
        : [{ kind: "add-grant", grant: grantIn(policy) }],
    mesh: (docs) => withBound(docs, [asked.id], grantIn(docs.policy)),
  };
};

/** The connections of requests that were approved without them (left halfway, or from the CLI). */
export const finishBoundEdit = (
  ids: readonly string[],
  names?: AccessEdit["names"],
): AccessEdit => ({
  names,
  // Changes nothing there; it says what the requests gave.
  policy: () => [],
  mesh: (docs) => withBound(docs, ids),
});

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
