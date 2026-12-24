import type { Grant, Grantee, MachineDetail, Service } from "../api/types";
import { grantWords, isLiveGrant, left } from "../lib/format";
import type { MeshGrant, MeshPorts, MeshRange } from "../signing/mesh";
import { portText } from "../services/types";
import { terminalAccounts } from "./mesh-rules";
import { effectivePolicy, granteeAccount } from "./reductions";

/*
 * 「誰可以使用」: one row per person or role, whichever signed document gives them something. The
 * machine policy says who sees the machine and logs in; the Mesh policy which ports open for them.
 * Pure: the page, a person's page and the share form all read this.
 */

/** The Mesh rules in effect; "none" before the machine joined, "unknown" to who may not read them. */
export type MeshView = readonly MeshGrant[] | "none" | "unknown";

/** What keeps a share from doing what it says, and what finishing it adds. */
export type Missing =
  | "account" // SSH without saying as which account
  | "identity" // the person started a new signing chain since
  | "ssh-off"
  | "cert-off"
  | "join" // the machine has no Mesh policy, so nothing connects
  | "ports" // 所有服務, but not every service's port is open
  | "terminal" // the account is not allowed in the web terminal
  | "bound"; // an approved request whose ports are not open yet

export type AccessRow = {
  /** `user/<id>` or `role/<id>`. */
  key: string;
  who: Grantee;
  /** Without 「角色」: `whoName` says that. */
  name: string;
  username: string;
  /** Live grants of the machine policy; `bound`: what a request gave one computer only. */
  grants: Grant[];
  bound: Grant[];
  mesh: MeshGrant[];
  /** What the share gives, all parts together; what is bound to one computer is not in it. */
  every: boolean;
  services: string[];
  /** Open ports no service stands for. */
  extra: MeshPorts;
  accounts: string[];
  ssh: boolean;
  /** Each distinct end of its parts, the earliest first; null is no end. */
  ends: (string | null)[];
  missing: Missing[];
};

export const rangesOf = (service: Pick<Service, "protocol" | "port">): MeshRange => ({
  proto: service.protocol === "UDP" ? "UDP" : "TCP",
  from: service.port,
  to: service.port,
});
/** Port 22 is SSH's own choice, never a service to pick. */
export const shareable = <T extends Pick<Service, "port">>(services: readonly T[]) =>
  services.filter((service) => service.port !== 22);
const within = (range: MeshRange, ports: MeshPorts) =>
  ports === "all" ||
  ports.some((r) => r.proto === range.proto && r.from <= range.from && r.to >= range.to);
const sameRange = (a: MeshRange, b: MeshRange) =>
  a.proto === b.proto && a.from === b.from && a.to === b.to;
const SSH_RANGE: MeshRange = { proto: "TCP", from: 22, to: 22 };

/** Every open port of these rules, each once. */
export function portsOf(grants: readonly Pick<MeshGrant, "ports">[]): MeshPorts {
  const all: MeshRange[] = [];
  for (const { ports } of grants) {
    if (ports === "all") return "all";
    for (const range of ports) if (!all.some((r) => sameRange(r, range))) all.push(range);
  }
  return all;
}

/** A grant as either source writes it: a signed document its computer's key, Connect's list a row. */
type Bindable = Pick<Grant, "id" | "grantee" | "permissions"> & {
  deviceKey?: string;
  deviceKeyId?: string | null;
};

/**
 * The ports that go with what one request gives one computer: every service when it asks for them,
 * and, when it only asks for what that computer has already, the ports it has until then. Without
 * SSH: hsulabd takes no login that is bound to a computer. Empty when no port goes with it.
 */
export function boundPorts(
  grant: Bindable,
  {
    grants,
    services,
    mesh,
  }: {
    /** The live grants of the machine policy. */
    grants: readonly Bindable[];
    services: readonly Pick<Service, "protocol" | "port">[];
    mesh: readonly MeshGrant[];
  },
): MeshPorts {
  const theirs = (who: MeshGrant["grantee"] | Grantee) =>
    who.type === grant.grantee.type && "id" in who && who.id === grant.grantee.id;
  const anywhere = (item: Bindable) => !item.deviceKey && !item.deviceKeyId;
  // What another computer of theirs was given is not what this one has.
  const held = grants.filter(
    (item) =>
      item.id !== grant.id &&
      theirs(item.grantee) &&
      (anywhere(item) ||
        (item.deviceKey === grant.deviceKey && item.deviceKeyId === grant.deviceKeyId)),
  );
  const extending = grant.permissions.every((permission) =>
    held.some((item) => item.permissions.includes(permission)),
  );
  const kept = extending
    ? portsOf(
        mesh.filter(
          (rule) =>
            rule.id !== grant.id &&
            (!rule.deviceKey || held.some((item) => item.id === rule.id)) &&
            theirs(rule.grantee),
        ),
      )
    : [];
  if (kept === "all") return kept;
  return portsOf([
    {
      ports: grant.permissions.includes("FORWARD") ? shareable(services).map(rangesOf) : [],
    },
    { ports: kept.filter((range) => !sameRange(range, SSH_RANGE)) },
  ]);
}

/** Whether a row's rules reach this service's port. */
export const opens = (row: Pick<AccessRow, "mesh">, service: Pick<Service, "protocol" | "port">) =>
  within(rangesOf(service), portsOf(row.mesh));

const time = (end: string | null) => (end ? Date.parse(end) : Infinity);

export function mergeAccess(
  machine: MachineDetail,
  mesh: MeshView,
  names: ReadonlyMap<string, string> = new Map(),
  now = Date.now(),
): AccessRow[] {
  const effective = effectivePolicy(machine);
  const { services } = effective;
  const revoked = new Set(machine.grants.filter((g) => g.revokedAt).map((g) => g.id));
  // 停用 SSH 登入 takes the login at once, though the signed share still names the account.
  const stopped = new Set(
    effective.reductions
      .filter((item) => item.kind === "remove_grantee_account")
      .map((item) => item.target),
  );
  const rows = new Map<string, { who: Grantee; grants: Grant[]; mesh: MeshGrant[] }>();
  const rowOf = (who: Grantee) => {
    const key = `${who.type}/${who.id}`;
    const row = rows.get(key) ?? { who, grants: [], mesh: [] };
    rows.set(key, row);
    return row;
  };
  for (const grant of machine.grants)
    if (isLiveGrant(grant, now)) rowOf(grant.grantee).grants.push(grant);
  // A share stopped without a signature stays in the signed rules, but the machine refuses it.
  if (Array.isArray(mesh))
    for (const grant of mesh as readonly MeshGrant[]) {
      const { grantee } = grant;
      if (!("id" in grantee) || grantee.type === "group") continue;
      if (revoked.has(grant.id) || (grant.expiresAt && Date.parse(grant.expiresAt) <= now))
        continue;
      rowOf(grantee as Grantee).mesh.push(grant);
    }
  const inTerminal = Array.isArray(mesh) ? terminalAccounts(mesh as readonly MeshGrant[]) : [];

  return [...rows].map(([key, row]) => {
    const summary = machine.grants.find(
      (grant) => grant.grantee.type === row.who.type && grant.grantee.id === row.who.id,
    );
    const signer = machine.policy?.signers.find((item) => item.userId === row.who.id);
    const grants = row.grants.filter((grant) => !grant.deviceKeyId);
    const open = row.mesh.filter((grant) => !grant.deviceKey);
    const every = grants.some((grant) => grant.permissions.includes("FORWARD"));
    // A login is per person: a role never gets one, whatever an old share says.
    // The machine policy alone gives one: an account only the Mesh rule still names opens nothing.
    const logins =
      row.who.type === "user" ? grants.filter((grant) => grant.permissions.includes("SSH")) : [];
    const accounts = [
      ...new Set(
        logins.length ? [...logins, ...open].flatMap((grant) => grant.sshAccounts ?? []) : [],
      ),
    ].filter((account) => !stopped.has(granteeAccount(row.who.id, account)));
    const ssh = accounts.length > 0 || logins.some((grant) => !grant.sshAccounts.length);
    const ports = portsOf(open);
    const named = shareable(services).filter((service) =>
      ports === "all" ? false : ports.some((range) => sameRange(range, rangesOf(service))),
    );
    const extra =
      ports === "all"
        ? ports
        : ports.filter(
            (range) =>
              !named.some((service) => sameRange(range, rangesOf(service))) &&
              !(sameRange(range, SSH_RANGE) && open.some((g) => g.sshAccounts?.length)),
          );
    const roots = new Set(
      [...grants.map((g) => g.grantee), ...open.map((g) => g.grantee)].flatMap((who) =>
        "chainRootKeyId" in who && who.chainRootKeyId ? [who.chainRootKeyId] : [],
      ),
    );
    const missing: Missing[] = [];
    if (ssh && !accounts.length) missing.push("account");
    if (roots.size > 1) missing.push("identity");
    if (ssh && !effective.sshEnabled) missing.push("ssh-off");
    else if (ssh && !effective.portalCert) missing.push("cert-off");
    if (mesh === "none" && (every || ssh)) missing.push("join");
    if (Array.isArray(mesh)) {
      if (every && shareable(services).some((s) => !within(rangesOf(s), ports)))
        missing.push("ports");
      if (ssh && accounts.length && !accounts.every((name) => inTerminal.includes(name)))
        missing.push("terminal");
    }
    if (mesh !== "unknown") {
      const rules = mesh === "none" ? [] : mesh;
      const live = machine.grants.filter((grant) => isLiveGrant(grant, now));
      const waits = (grant: Grant) =>
        !rules.some((rule) => rule.id === grant.id) &&
        boundPorts(grant, { grants: live, services, mesh: rules }).length > 0;
      if (row.grants.some((grant) => grant.deviceKeyId && waits(grant))) missing.push("bound");
    }
    const ends = [
      ...new Set(
        (grants.length || open.length ? [...grants, ...open] : [...row.grants, ...row.mesh]).map(
          (part) =>
            // Both documents write whole seconds, in one form or the other.
            part.expiresAt ? new Date(part.expiresAt).toISOString() : null,
        ),
      ),
    ].sort((a, b) => time(a) - time(b));
    return {
      key,
      who: { ...row.who, ...(roots.size ? { chainRootKeyId: [...roots][0] } : {}) },
      name:
        summary?.granteeName ||
        names.get(key) ||
        signer?.name ||
        (row.who.type === "role" ? "" : "成員 ") + row.who.id.slice(0, 8),
      username: summary?.granteeUsername || signer?.username || "",
      grants,
      bound: row.grants.filter((grant) => grant.deviceKeyId),
      mesh: row.mesh,
      every,
      services: (every ? shareable(services) : named).map((s) => s.name),
      extra,
      accounts,
      ssh,
      ends,
      missing,
    };
  });
}

/** 「王小明」, 「角色 助教」. */
export const whoName = ({ who, name }: { who: Pick<Grantee, "type">; name: string }) =>
  who.type === "role" ? `角色 ${name}` : name;

/** 「Jupyter、SSH（alice）」: what a row gives, in a few words. */
export function accessWords(
  row: Pick<AccessRow, "every" | "services" | "extra" | "accounts" | "ssh">,
): string {
  const parts = [
    ...(row.extra === "all" ? ["全部連接埠"] : row.every ? ["所有服務"] : row.services),
    ...(row.extra !== "all" && row.extra.length ? [portText(row.extra)] : []),
    ...(row.ssh ? [row.accounts.length ? `SSH（${row.accounts.join("、")}）` : "SSH"] : []),
  ];
  return parts.length ? parts.join("、") : "只看狀態";
}

/** Whether the row has more than what a request gave one computer. */
export const isShared = (row: Pick<AccessRow, "grants" | "mesh">) =>
  row.grants.length > 0 || row.mesh.some((rule) => !rule.deviceKey);

/**
 * All a row gives, with what a request gave one computer: 「jupyter、SSH（只限 MacBook Air）」. Next
 * to a share, that part also says its own end: `endWords` says the share's.
 */
export function rowWords(row: AccessRow, now = Date.now()): string {
  const shared = isShared(row);
  const bound = row.bound.map((grant) => {
    const only = `只限 ${grant.deviceLabel ?? "一台電腦"}`;
    const end = shared && grant.expiresAt ? `，${left(grant.expiresAt, now)}` : "";
    return `${grantWords(grant)}（${only}${end}）`;
  });
  return [...(shared ? [accessWords(row)] : []), ...bound].join("、") || "只看狀態";
}

/** 「剩 6 天」, 「不限期」, or the earliest of several ends. */
export function endWords(ends: AccessRow["ends"], now = Date.now()): string {
  const [first] = ends;
  if (!first) return "不限期";
  return ends.length > 1 ? `最早的${left(first, now)}` : left(first, now);
}

export const missingWords: Record<Missing, string> = {
  account: "還沒選 SSH 帳號",
  identity: "對方重新開啟過簽署，需要重新分享",
  "ssh-off": "這台機器的 SSH 已關閉",
  "cert-off": "HsuLab 帳號登入已關閉",
  join: "這台機器還沒開啟連線",
  ports: "有服務還沒開放給對方",
  terminal: "終端機尚未允許這個帳號",
  bound: "核准的請求還沒開放連線",
};

/** Only the form can finish these: something has to be chosen. */
export const needsForm = (row: Pick<AccessRow, "missing">) =>
  row.missing.some((item) => item === "account" || item === "identity");

/** A rule with an idle expiry stops after this many days without use; a role's may go without. */
export const IDLE_DAYS = 30;
/** Whether a rule may have stopped so: when it was last used, only the machine knows. */
export const maybeIdle = (
  rule: Pick<MeshGrant, "idleExpiry" | "startsAt">,
  now = Date.now(),
): boolean => Boolean(rule.idleExpiry) && now - Date.parse(rule.startsAt) > IDLE_DAYS * 86_400_000;
/** Whether that may have happened to a share without an end. */
export const mayHaveLapsed = (row: Pick<AccessRow, "ends" | "mesh">, now = Date.now()) =>
  row.ends.includes(null) && row.mesh.some((rule) => maybeIdle(rule, now));
