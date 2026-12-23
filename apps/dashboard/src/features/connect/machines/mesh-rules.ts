import type { MachineDetail } from "../api/types";
import { isAccountName, isLiveGrant } from "../lib/format";
import { policyTime, SigningError } from "../signing/document";
import {
  permitsSSH,
  type MeshGrant,
  type MeshPorts,
  type MeshRange,
  type MeshSource,
} from "../signing/mesh";
import { effectivePolicy } from "./reductions";

export const sourceKey = (who: MeshSource) => ("id" in who ? who.type + "/" + who.id : who.type);
export const sourceName = (source: MeshSource, names: ReadonlyMap<string, string>) => {
  switch (source.type) {
    case "gateway":
      return "網址閘道";
    case "web-terminal":
      return "網頁終端機";
    case "owner-machines":
      return "我的其他機器";
    default:
      return (
        { user: "成員", role: "角色", group: "機器群組" }[source.type] +
        " · " +
        (names.get(sourceKey(source)) ?? source.id)
      );
  }
};
/** The names a machine's own detail gives for its rules' sources. */
export function meshNames(machine: MachineDetail): Map<string, string> {
  const names = new Map<string, string>();
  for (const signer of machine.policy?.signers ?? [])
    if (signer.name) names.set("user/" + signer.userId, signer.name);
  for (const g of machine.grants)
    if (g.granteeName) names.set(g.grantee.type + "/" + g.grantee.id, g.granteeName);
  return names;
}
export const portText = (ports: MeshPorts) =>
  ports === "all"
    ? "所有 TCP、UDP 連接埠及 ping"
    : ports.length === 0
      ? "只看狀態"
      : ports.map((r) => r.proto + " " + r.from + (r.from === r.to ? "" : "-" + r.to)).join("、");

export function parseRanges(text: string): MeshRange[] {
  const ranges: MeshRange[] = [];
  for (const part of text.split(/[,，、\n]/)) {
    const fields = /^(TCP|UDP)[ :]+([1-9]\d{0,4})(?:\s*-\s*([1-9]\d{0,4}))?$/i.exec(part.trim());
    if (!fields)
      throw new SigningError("mesh_port", "請輸入協定和連接埠，例如 TCP 443、UDP 5000-5010。");
    const from = Number(fields[2]),
      to = Number(fields[3] ?? fields[2]);
    if (from > to || to > 65535)
      throw new SigningError("mesh_port", "連接埠須介於 1 到 65535，範圍由小到大。");
    ranges.push({ proto: fields[1]!.toUpperCase() === "TCP" ? "TCP" : "UDP", from, to });
  }
  return ranges;
}

export function newGrant(grantee: MeshSource): MeshGrant {
  const type = grantee.type;
  return {
    id: crypto.randomUUID(),
    grantee,
    ports: type === "group" || type === "owner-machines" ? "all" : [],
    startsAt: policyTime(new Date()),
    ...(["user", "role", "group"].includes(type) ? { idleExpiry: 30 } : {}),
  };
}

export function withAccounts(g: MeshGrant, accounts: string[]): MeshGrant {
  const next = { ...g };
  if (accounts.length) next.sshAccounts = accounts;
  else delete next.sshAccounts;
  return next;
}

export function withPorts(g: MeshGrant, ports: MeshPorts): MeshGrant {
  if (g.sshAccounts?.length && !permitsSSH(ports))
    throw new SigningError("mesh_ssh", "請保留 TCP 22，或先取消這條規則的 SSH 帳號。");
  return { ...g, ports };
}

// Keep identifiers, device pins, deadlines and activation clocks during edits.
// Removing an ingress is explicit. Selecting it again before save restores the original ID.
export function setIngress(
  grants: MeshGrant[],
  original: MeshGrant[],
  type: "gateway" | "web-terminal",
  values: string[],
) {
  const other = grants.filter((g) => g.grantee.type !== type);
  if (!values.length) return other;
  const current =
    grants.find((g) => g.grantee.type === type) ??
    original.find((g) => g.grantee.type === type) ??
    newGrant({ type });
  const ports: MeshRange[] = (type === "gateway" ? values.map(Number) : [22]).map((port) => ({
    proto: "TCP",
    from: port,
    to: port,
  }));
  return [...other, withAccounts({ ...current, ports }, type === "gateway" ? [] : values)];
}

/** The parts of a machine policy that limit the two entrances. */
type EdgePolicy = {
  ownerUserId?: string;
  signers?: { userId: string; chainRootKeyId: string }[];
  services?: { name: string; protocol: string; port: number; publicRoute: boolean }[];
  grants?: {
    grantee: { type: string; id: string; chainRootKeyId?: string };
    permissions: readonly string[];
    sshAccounts: readonly string[];
    deviceKey?: string | null;
    expiresAt?: string | null;
  }[];
  ssh?: {
    enabled?: boolean;
    portalCert?: boolean;
    accountMap?: {
      grantee: { type: string; id: string; chainRootKeyId?: string };
      accounts: string[];
    }[];
  };
  adminsAllowed?: { sshAccounts?: string[] };
};

/**
 * The most the URL gateway and the web terminal may be given, as Connect decides it (meshEdgeScope)
 * from the machine policy. Never infer SSH from a username, an all-ports permission or a role.
 * Connect checks again on upload. `owner`: the owner's own mapped accounts.
 */
export function edgeScope(policy: EdgePolicy, now = Date.now()) {
  const gateway = new Map<string, string>();
  for (const svc of policy.services ?? [])
    if (svc.publicRoute && svc.protocol === "HTTP" && svc.port !== 22)
      gateway.set(String(svc.port), svc.name);
  const accounts = new Set<string>();
  const owner = new Set<string>();
  const { ssh } = policy;
  if (ssh?.enabled && ssh.portalCert) {
    for (const account of policy.adminsAllowed?.sshAccounts ?? []) accounts.add(account);
    const allowed = new Set<string>();
    for (const grant of policy.grants ?? [])
      if (
        grant.grantee.type === "user" &&
        !grant.deviceKey &&
        grant.permissions.includes("SSH") &&
        (!grant.expiresAt || Date.parse(grant.expiresAt) > now)
      )
        for (const account of grant.sshAccounts)
          allowed.add([grant.grantee.id, grant.grantee.chainRootKeyId ?? "", account].join("/"));
    for (const { grantee: g, accounts: bound } of ssh.accountMap ?? []) {
      if (g.type !== "user" || !g.chainRootKeyId) continue;
      const pinned =
        g.id === policy.ownerUserId &&
        policy.signers?.some((s) => s.userId === g.id && s.chainRootKeyId === g.chainRootKeyId);
      for (const account of bound) {
        if (pinned) owner.add(account);
        // Older grant summaries omit the root. The pinned account mapping is still required and
        // the server validates its binding on save.
        if (
          pinned ||
          allowed.has([g.id, g.chainRootKeyId, account].join("/")) ||
          allowed.has([g.id, "", account].join("/"))
        )
          accounts.add(account);
      }
    }
  }
  return {
    gateway,
    accounts: [...accounts].filter(isAccountName),
    owner: [...owner].filter(isAccountName),
  };
}

/** The same for a machine as it stands now, with its unsigned reductions folded in. */
export function ingressChoices(machine: MachineDetail) {
  const now = effectivePolicy(machine);
  return edgeScope({
    ownerUserId: machine.ownerUserId,
    signers: machine.policy?.signers,
    services: now.services,
    grants: machine.grants
      .filter((grant) => isLiveGrant(grant, Date.now()))
      .map((grant) => ({ ...grant, deviceKey: grant.deviceKeyId })),
    ssh: { enabled: now.sshEnabled, portalCert: now.portalCert, accountMap: now.accountMap },
    adminsAllowed: { sshAccounts: now.adminsAccounts },
  });
}

/**
 * The rules without what the machine policy does not allow the two entrances. Connect refuses the
 * whole version otherwise; its own drafts are narrowed the same way.
 */
export function withinScope(grants: MeshGrant[], scope: ReturnType<typeof edgeScope>): MeshGrant[] {
  return grants.flatMap((grant) => {
    if (grant.grantee.type === "gateway" && grant.ports !== "all") {
      const ports = grant.ports.filter((range) => scope.gateway.has(String(range.from)));
      return ports.length ? [{ ...grant, ports }] : [];
    }
    if (grant.grantee.type === "web-terminal") {
      const accounts = (grant.sshAccounts ?? []).filter((name) => scope.accounts.includes(name));
      return accounts.length ? [{ ...grant, sshAccounts: accounts }] : [];
    }
    return [grant];
  });
}

/** The accounts the web terminal may use. */
export const terminalAccounts = (grants: readonly MeshGrant[]) =>
  grants.find((grant) => grant.grantee.type === "web-terminal")?.sshAccounts ?? [];

// Keep the protocols separate in the form. A blank field never grants access.
export type PortInputs = Record<"TCP" | "UDP", string>;
export function portInputs(ports: MeshPorts): PortInputs {
  const fields: PortInputs = { TCP: "", UDP: "" };
  if (ports !== "all")
    for (const { proto, from, to } of ports) {
      fields[proto] += (fields[proto] ? ", " : "") + from + (from === to ? "" : "-" + to);
    }
  return fields;
}

export function readPortInputs(input: PortInputs, original: MeshPorts): MeshRange[] {
  const previous = portInputs(original);
  if (
    original !== "all" &&
    original.length &&
    previous.TCP === input.TCP &&
    previous.UDP === input.UDP
  )
    return original;
  const ranges = (["TCP", "UDP"] as const).flatMap((proto) => {
    if (!input[proto].trim()) return [];
    const parts = input[proto].split(/[,，、\n]/);
    if (parts.some((p) => !/^\s*\d+(?:\s*-\s*\d+)?\s*$/.test(p)))
      throw new SigningError("mesh_port", proto + " 請填數字或範圍，例如 443, 8000-8010。");
    return parseRanges(parts.map((p) => proto + " " + p.trim()).join(","));
  });
  if (!ranges.length) throw new SigningError("mesh_port", "請至少填一個 TCP 或 UDP 連接埠。");
  return ranges;
}
