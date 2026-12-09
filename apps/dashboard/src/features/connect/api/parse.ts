import { UserFacingError } from "@/lib/errors";
import type {
  AccessRequest,
  Authority,
  AuthorityChange,
  AuthorityChangeStatus,
  AuthorityTarget,
  Capability,
  AccountConfirmation,
  AccountRemovalStatus,
  ActivityEvent,
  DeletionPreview,
  DeviceKey,
  DeviceLinkRequest,
  EnrollmentApproval,
  EnrollmentPreview,
  Grant,
  Grantee,
  Inventory,
  KeyGrant,
  LocalAccount,
  Machine,
  MachineDetail,
  MetricsSample,
  Permission,
  Person,
  PolicySettings,
  PolicyVersion,
  Reduction,
  ReductionKind,
  ServiceView,
  Signer,
} from "./types";

/*
 * The Connect trust boundary: responses are checked before any page reads them. Contract
 * fields are required; GAP fields are read when present and well-formed, else ignored.
 */

const bad = () => new UserFacingError("HsuLab Connect 的回應格式不符。請確認前後端契約。");

type Obj = Record<string, unknown>;
export const obj = (value: unknown): Obj => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw bad();
  return value as Obj;
};
export const str = (value: unknown): string => {
  if (typeof value !== "string") throw bad();
  return value;
};
const num = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw bad();
  return value;
};
const bool = (value: unknown): boolean => {
  if (typeof value !== "boolean") throw bad();
  return value;
};
const nullable = <T>(value: unknown, read: (value: unknown) => T): T | null =>
  value === null || value === undefined ? null : read(value);
const optional = <T>(value: unknown, read: (value: unknown) => T): T | undefined => {
  if (value === undefined || value === null) return undefined;
  try {
    return read(value);
  } catch {
    return undefined;
  }
};
export const list = <T>(value: unknown, read: (value: unknown) => T): T[] => {
  if (!Array.isArray(value)) throw bad();
  return value.map(read);
};
const oneOf =
  <T extends string>(options: readonly T[]) =>
  (value: unknown): T => {
    if (typeof value !== "string" || !options.includes(value as T)) throw bad();
    return value as T;
  };

const permission = oneOf<Permission>(["VIEW", "FORWARD", "SSH"]);
const grantee = (value: unknown): Grantee => {
  const data = obj(value);
  return {
    type: oneOf(["user", "role"] as const)(data.type),
    id: str(data.id),
    chainRootKeyId: optional(data.chainRootKeyId, str),
  };
};
const signer = (value: unknown): Signer => {
  const data = obj(value);
  return {
    userId: str(data.userId),
    name: str(data.name),
    username: optional(data.username, str) ?? "",
    chainRootKeyId: str(data.chainRootKeyId),
  };
};

export function parseMachine(value: unknown): Machine {
  const data = obj(value);
  return {
    id: str(data.id),
    name: str(data.name),
    kind: oneOf(["PERSONAL", "LAB"] as const)(data.kind),
    ownerUserId: optional(data.ownerUserId, str),
    hostname: nullable(data.hostname, str),
    os: nullable(data.os, str),
    arch: nullable(data.arch, str),
    daemonVersion: nullable(data.daemonVersion, str),
    online: bool(data.online),
    transport: nullable(data.transport || null, oneOf(["quic", "tcp", "ws"] as const)),
    lastOnlineAt: nullable(data.lastOnlineAt, str),
    policyVersion: num(data.policyVersion),
    disabled: optional(data.disabled, bool),
    mine: bool(data.mine),
    permissions: list(data.permissions, permission),
    redirectedFrom: optional(data.redirectedFrom, str),
    ownerName: optional(data.ownerName, str),
    ownerUsername: optional(data.ownerUsername, str),
    canSign: optional(data.canSign, bool),
    discoverable: optional(data.discoverable, bool),
    latestVersion: optional(data.latestVersion, str),
    myGrantExpiresAt: optional(data.myGrantExpiresAt, str),
    pendingRequestCount: optional(data.pendingRequestCount, num),
  };
}

export function parseGrant(value: unknown): Grant {
  const data = obj(value);
  return {
    id: str(data.id),
    grantee: grantee(data.grantee),
    permissions: list(data.permissions, permission),
    sshAccounts: list(data.sshAccounts, str),
    deviceKeyId: nullable(data.deviceKeyId, str),
    expiresAt: nullable(data.expiresAt, str),
    policyVersion: num(data.policyVersion),
    requestId: nullable(data.requestId, str),
    revokedAt: nullable(data.revokedAt, str),
    createdAt: str(data.createdAt),
    granteeName: optional(data.granteeName, str),
    granteeUsername: optional(data.granteeUsername, str),
    deviceLabel: nullable(data.deviceLabel, str),
  };
}

const service = (value: unknown): ServiceView => {
  const data = obj(value);
  return {
    name: str(data.name),
    protocol: oneOf(["TCP", "HTTP", "UDP"] as const)(data.protocol),
    port: num(data.port),
    publicRoute: bool(data.publicRoute),
    routes: list(data.routes, (route) => {
      const item = obj(route);
      return { routeId: str(item.routeId), host: str(item.host) };
    }),
    users: num(data.users),
    mounted: nullable(data.mounted, bool),
  };
};

const inventory = (value: unknown): Inventory => {
  const data = obj(value);
  const group = <T>(raw: unknown, read: (item: Record<string, unknown>) => T) =>
    raw === undefined || raw === null ? undefined : read(obj(raw));
  const s = (raw: unknown) => optional(raw, str);
  const n = (raw: unknown) => optional(raw, num);
  const rows = <T>(raw: unknown, read: (item: Record<string, unknown>) => T) =>
    optional(raw, (items) => list(items, (item) => read(obj(item)))) ?? [];
  const oneOf = <T extends string>(raw: unknown, allowed: readonly T[]) => {
    const value = s(raw);
    return allowed.includes(value as T) ? (value as T) : undefined;
  };
  return {
    cpu: group(data.cpu, (cpu) => ({
      vendor: s(cpu.vendor),
      model: s(cpu.model),
      cores: n(cpu.cores),
      threads: n(cpu.threads),
      baseHz: n(cpu.baseHz),
      maxHz: n(cpu.maxHz),
    })),
    memory: group(data.memory, (memory) => ({
      totalBytes: n(memory.totalBytes),
      type: s(memory.type),
      speedMTs: n(memory.speedMTs),
    })),
    system: group(data.system, (system) => ({ vendor: s(system.vendor), model: s(system.model) })),
    gpus: rows(data.gpus, (gpu) => ({
      vendor: s(gpu.vendor),
      model: s(gpu.model),
      memoryBytes: n(gpu.memoryBytes),
      driverVersion: s(gpu.driverVersion),
    })),
    drives: rows(data.drives, (drive) => ({
      model: s(drive.model),
      sizeBytes: n(drive.sizeBytes),
      kind: oneOf(drive.kind, ["nvme", "ssd", "hdd"] as const),
    })),
    interfaces: rows(data.interfaces, (item) => ({
      name: str(item.name),
      kind: oneOf(item.kind, ["ethernet", "wifi", "other"] as const),
      speedMbps: n(item.speedMbps),
    })),
    disks: rows(data.disks, (disk) => ({ mount: str(disk.mount), totalBytes: n(disk.totalBytes) })),
  };
};

const reductionKind = oneOf<ReductionKind>([
  "disable_ssh",
  "disable_portal_cert",
  "remove_service",
  "unpublish_route",
  "disable_admins",
  "disable_shared_server",
  "remove_grantee_account",
]);

export function parseReduction(value: unknown): Reduction {
  const data = obj(value);
  return {
    id: str(data.id),
    machineId: str(data.machineId),
    kind: reductionKind(data.kind),
    target: typeof data.target === "string" ? data.target : "",
    serverTime: str(data.serverTime),
    seq: num(data.seq),
  };
}

/** Every summary field is optional in the contract; absent reads as off or empty. */
const policySettings = (value: unknown): PolicySettings => {
  const data = obj(value);
  const ssh = optional(data.ssh, obj) ?? {};
  const shared = optional(ssh.sharedServer, obj) ?? {};
  const admins = optional(data.adminsAllowed, obj) ?? {};
  const strings = (item: unknown) => optional(item, (raw) => list(raw, str)) ?? [];
  return {
    ssh: {
      enabled: ssh.enabled === true,
      portalCert: ssh.portalCert === true,
      accountMap:
        optional(ssh.accountMap, (entries) =>
          list(entries, (entry) => {
            const item = obj(entry);
            return { grantee: grantee(item.grantee), accounts: list(item.accounts, str) };
          }),
        ) ?? [],
      sharedServer: { enabled: shared.enabled === true, groups: strings(shared.groups) },
    },
    adminsAllowed: { tunnel: admins.tunnel === true, sshAccounts: strings(admins.sshAccounts) },
    ownerAnyPort: data.ownerAnyPort === true,
    signers: optional(data.signers, (items) => list(items, signer)) ?? [],
  };
};

const capability = oneOf<Capability>(["view_all", "reduce", "sign", "approve", "handover"]);

const authority = (value: unknown): Authority => {
  const data = obj(value);
  return { type: oneOf(["user", "lab"] as const)(data.type), userId: str(data.userId) };
};

const authorityTarget = (value: unknown): AuthorityTarget => {
  const data = obj(value);
  return {
    type: oneOf(["user", "lab"] as const)(data.type),
    userId: optional(data.userId, str),
    username: optional(data.username, str),
  };
};

/** An authority change; `payload` and `challenge` are present in the detail and offer views only. */
export function parseAuthorityChange(value: unknown): AuthorityChange {
  const data = obj(value);
  const proposer = obj(data.proposedBy);
  return {
    id: str(data.id),
    machineId: str(data.machineId),
    status: oneOf<AuthorityChangeStatus>([
      "PENDING_ACCEPTANCE",
      "PENDING_SIGNATURE",
      "APPLIED",
      "DECLINED",
      "CANCELED",
    ])(data.status),
    previousOwner: oneOf(["keep", "remove"] as const)(data.previousOwner),
    target: authorityTarget(data.target),
    proposedBy: {
      userId: str(proposer.userId),
      name: optional(proposer.name, str),
      username: optional(proposer.username, str),
    },
    version: num(data.version),
    prevHash: str(data.prevHash),
    offerHash: str(data.offerHash),
    stale: bool(data.stale),
    payload: nullable(data.payload, str),
    challenge: optional(data.challenge, str),
    createdAt: str(data.createdAt),
    updatedAt: str(data.updatedAt),
    appliedVersion: nullable(data.appliedVersion, num),
    machineName: optional(data.machineName, str),
  };
}

export function parseMachineDetail(value: unknown): MachineDetail {
  const data = obj(value);
  const pending = optional(data.pendingCommand, obj);
  return {
    ...parseMachine(data),
    inventory: optional(data.inventory, inventory) ?? null,
    sshLogin: nullable(data.sshLogin, (raw) => {
      const login = obj(raw);
      return {
        accounts: list(login.accounts, str),
        sameNameDefault: optional(login.sameNameDefault, bool) ?? false,
      };
    }),
    sshd: nullable(data.sshd, (raw) => {
      const sshd = obj(raw);
      return {
        listening: bool(sshd.listening),
        hostKeys: bool(sshd.hostKeys),
        accounts: list(sshd.accounts, (item) => {
          const account = obj(item);
          return {
            username: str(account.username),
            exists: bool(account.exists),
            system: optional(account.system, bool) ?? false,
          };
        }),
        loginAccounts: nullable(sshd.loginAccounts, (raw) => list(raw, str)),
        rootLogin: rootLoginOf(sshd.rootLogin),
        reportedAt: nullable(sshd.reportedAt, str),
      };
    }),
    sshLogins:
      optional(data.sshLogins, (raw) =>
        list(raw, (item) => {
          const entry = obj(item);
          return {
            source: oneOf(["owner", "grant", "admin"] as const)(entry.source),
            grantId: str(entry.grantId),
            accounts: list(entry.accounts, str),
            sameNameDefault: optional(entry.sameNameDefault, bool) ?? false,
          };
        }),
      ) ?? [],
    adminAccess:
      optional(data.adminAccess, (raw) =>
        nullable(raw, (value) => {
          const admin = obj(value);
          return {
            sshEnabled: bool(admin.sshEnabled),
            portalCert: bool(admin.portalCert),
            accounts: list(admin.accounts, str),
            root: bool(admin.root),
            forward: bool(admin.forward),
            rootLogin: rootLoginOf(admin.rootLogin),
          };
        }),
      ) ?? null,
    addresses: list(data.addresses, str),
    services: list(data.services, service),
    grants: list(data.grants, parseGrant),
    pendingCommand: pending
      ? {
          id: str(pending.id),
          kind: oneOf(["restart", "update", "remove"] as const)(pending.kind),
          createdAt: optional(pending.createdAt, str),
        }
      : null,
    policy: nullable(data.policy, policySettings),
    machineKey: optional(data.machineKey, str),
    machineKeyId: optional(data.machineKeyId, str),
    noiseKey: nullable(data.noiseKey, str),
    autoUpdate: optional(data.autoUpdate, bool),
    latestVersion: nullable(data.latestVersion, str),
    appliedPolicyVersion: nullable(data.appliedPolicyVersion, num),
    relayHealthy: data.relayHealthy !== false,
    networkRxBytesPerSec: nullable(data.networkRxBytesPerSec, num),
    networkTxBytesPerSec: nullable(data.networkTxBytesPerSec, num),
    grantId: nullable(data.grantId, str),
    routeHealth:
      optional(data.routeHealth, (items) =>
        list(items, (item) => {
          const entry = obj(item);
          return {
            routeId: str(entry.routeId),
            health: oneOf(["UNSPECIFIED", "OK", "SERVICE_DOWN", "PORT_NOT_LISTENING"] as const)(
              entry.health,
            ),
            reportedAt: str(entry.reportedAt),
          };
        }),
      ) ?? [],
    reductions: optional(data.reductions, (items) => list(items, parseReduction)) ?? [],
    portalCertSupported: optional(data.portalCertSupported, bool),
    connectedAt: optional(data.connectedAt, str),
    capabilities: list(data.capabilities, capability),
    authority: nullable(data.authority, authority),
    pendingAuthorityChange: nullable(data.pendingAuthorityChange, parseAuthorityChange),
  };
}

export function parseSample(value: unknown): MetricsSample {
  const data = obj(value);
  return {
    t: str(data.t),
    cpuPercent: num(data.cpuPercent),
    memoryUsedBytes: num(data.memoryUsedBytes),
    gpus: optional(data.gpus, (gpus) =>
      list(gpus, (gpu) => {
        const item = obj(gpu);
        return {
          utilizationPercent: optional(item.utilizationPercent, num),
          memoryUsedBytes: optional(item.memoryUsedBytes, num),
          temperatureCelsius: optional(item.temperatureCelsius, num),
          powerWatts: optional(item.powerWatts, num),
          powerLimitWatts: optional(item.powerLimitWatts, num),
          smClockMhz: optional(item.smClockMhz, num),
        };
      }),
    ),
    disks: optional(data.disks, (disks) =>
      list(disks, (disk) => {
        const item = obj(disk);
        return {
          mount: optional(item.mount, str),
          usedBytes: optional(item.usedBytes, num),
          totalBytes: optional(item.totalBytes, num),
        };
      }),
    ),
    networkRxBytesPerSec: optional(data.networkRxBytesPerSec, num),
    networkTxBytesPerSec: optional(data.networkTxBytesPerSec, num),
    // Protocol v0.4.1 readings: optional, and a malformed one is dropped rather than failing
    // the whole sample.
    load1: optional(data.load1, num),
    load5: optional(data.load5, num),
    load15: optional(data.load15, num),
    swapUsedBytes: optional(data.swapUsedBytes, num),
    swapTotalBytes: optional(data.swapTotalBytes, num),
    memoryCacheBytes: optional(data.memoryCacheBytes, num),
    interfaces: optional(data.interfaces, (items) =>
      list(items, (entry) => {
        const item = obj(entry);
        return {
          name: str(item.name),
          rxBytesPerSec: num(item.rxBytesPerSec),
          txBytesPerSec: num(item.txBytesPerSec),
        };
      }),
    ),
  };
}

export function parseDeletionPreview(value: unknown): DeletionPreview {
  const data = obj(value);
  return {
    machineId: str(data.machineId),
    routes: list(data.routes, (route) => {
      const item = obj(route);
      return { routeId: str(item.routeId), host: str(item.host), service: str(item.service) };
    }),
    grants: list(data.grants, parseGrant),
    localAccounts: list(data.localAccounts, (account) => {
      const item = obj(account);
      return { username: str(item.username), homeBytes: nullable(item.homeBytes, num) };
    }),
    online: bool(data.online),
    lastSeenAt: nullable(data.lastSeenAt, str),
    openSessions: optional(data.openSessions, num),
  };
}

export function parseRequest(value: unknown): AccessRequest {
  const data = obj(value);
  const device = nullable(data.requesterDevice, obj);
  return {
    id: str(data.id),
    machineId: str(data.machineId),
    requesterUserId: str(data.requesterUserId),
    deviceKeyId: optional(data.deviceKeyId, str),
    requesterDevice: device
      ? {
          keyId: str(device.keyId),
          publicKey: str(device.publicKey),
          words: str(device.words),
          label: str(device.label),
        }
      : null,
    grantEndsAt: nullable(data.grantEndsAt, str),
    permissions: list(data.permissions, permission),
    sshAccounts: list(data.sshAccounts, str),
    durationSec: nullable(data.durationSec, num),
    reason: str(data.reason),
    status: oneOf(["PENDING", "APPROVED", "DENIED", "EXPIRED", "CANCELLED"] as const)(data.status),
    expiresAt: str(data.expiresAt),
    decidedAt: nullable(data.decidedAt, str),
    grantId: nullable(data.grantId, str),
    createdAt: str(data.createdAt),
    requesterName: optional(data.requesterName, str),
    requesterChainRootKeyId: nullable(data.requesterChainRootKeyId, str),
    machineName: optional(data.machineName, str),
    decidedByName: nullable(data.decidedByName, str),
  };
}

export function parseDeviceKey(value: unknown): DeviceKey {
  const data = obj(value);
  return {
    id: str(data.id),
    kind: oneOf(["CLI", "PASSKEY", "MACHINE"] as const)(data.kind),
    label: str(data.label),
    chainSeq: num(data.chainSeq),
    publicKey: str(data.publicKey),
    signedById: nullable(data.signedById, str),
    revokedAt: nullable(data.revokedAt, str),
    createdAt: str(data.createdAt),
    credentialId: nullable(data.credentialId, str),
    proofLength: optional(data.proofLength, num) ?? 0,
  };
}

export function parseKeyGrant(value: unknown): KeyGrant {
  const data = obj(value);
  return {
    grantId: str(data.grantId),
    machineId: str(data.machineId),
    machineName: str(data.machineName),
    granteeName: str(data.granteeName),
    permissions: list(data.permissions, permission),
    sshAccounts: list(data.sshAccounts, str),
    expiresAt: nullable(data.expiresAt, str),
    relation: oneOf(["bound", "signed"] as const)(data.relation),
  };
}

const signable = (value: unknown) => {
  const data = obj(value);
  return { payload: str(data.payload), challenge: str(data.challenge) };
};

export function parseEnrollmentPreview(value: unknown): EnrollmentPreview {
  const data = obj(value);
  return {
    machineId: str(data.machineId),
    name: str(data.name),
    kind: oneOf(["PERSONAL", "LAB"] as const)(data.kind),
    joinTokenFixesKind: data.joinTokenFixesKind === true,
    signers: list(data.signers, signer),
    signerChainFingerprint: str(data.signerChainFingerprint),
    signerChainWords: str(data.signerChainWords),
    approvalDraft: signable(data.approvalDraft),
    expiresAt: optional(data.expiresAt, str),
    hostname: optional(data.hostname, str),
    os: optional(data.os, str),
    requestIp: optional(data.requestIp, str),
    createdAt: optional(data.createdAt, str),
  };
}

export function parseEnrollmentApproval(value: unknown): EnrollmentApproval {
  const data = obj(value);
  return {
    ...parseMachineDetail(data),
    machineId: str(data.machineId),
    machineWords: str(data.machineWords),
    signers: list(data.signers, signer),
    signerChainFingerprint: str(data.signerChainFingerprint),
    signerChainWords: str(data.signerChainWords),
  };
}

/** `rootLogin`: allowed, refused, or null (not reported; an unknown word reads as not reported). */
function rootLoginOf(value: unknown): "allowed" | "refused" | null {
  return value === "allowed" || value === "refused" ? value : null;
}

export function parseActivity(value: unknown): ActivityEvent {
  const data = obj(value);
  return {
    id: str(data.id),
    at: str(data.at),
    kind: str(data.kind),
    person: str(data.person),
    service: nullable(data.service, str),
    device: nullable(data.device, str),
    deviceLabel: nullable(data.deviceLabel, str),
    grantId: nullable(data.grantId, str),
    account: optional(data.account, (raw) => nullable(raw, str)) ?? null,
    durationSec: nullable(data.durationSec, num),
    bytesIn: num(data.bytesIn),
    bytesOut: num(data.bytesOut),
  };
}

export function parseLocalAccount(value: unknown): LocalAccount {
  const data = obj(value);
  return {
    username: str(data.username),
    createdFor: str(data.createdFor),
    createdForUserId: str(data.createdForUserId),
    createdAt: str(data.createdAt),
    homeBytes: nullable(data.homeBytes, num),
    groups: list(data.groups, str),
  };
}

export function parsePolicyVersion(value: unknown): PolicyVersion {
  const data = obj(value);
  return {
    version: num(data.version),
    signedAt: str(data.signedAt),
    signerName: nullable(data.signerName || null, str),
    signerDevice: nullable(data.signerDevice || null, str),
    source: data.source === "local_reset" ? "local_reset" : "signed",
    summary: nullable(data.summary || null, str),
    headHash: str(data.headHash),
  };
}

export function parseRemovalStatus(value: unknown): AccountRemovalStatus {
  const data = obj(value);
  return {
    removalId: str(data.removalId),
    documentHash: str(data.documentHash),
    status: oneOf(["queued", "succeeded", "failed", "expired"] as const)(data.status),
    errorCode: nullable(data.errorCode || null, str),
    queuedAt: str(data.queuedAt),
    expiresAt: str(data.expiresAt),
    resultAt: nullable(data.resultAt, str),
    online: optional(data.online, bool),
  };
}

export function parseConfirmation(value: unknown): AccountConfirmation {
  const data = obj(value);
  return {
    id: str(data.id),
    account: str(data.account),
    status: oneOf(["pending", "approved", "created", "failed", "expired"] as const)(data.status),
    code: nullable(data.code || null, str),
    expiresAt: str(data.expiresAt),
    resultAt: nullable(data.resultAt, str),
  };
}

export function parsePerson(value: unknown): Person {
  const data = obj(value);
  return {
    id: str(data.id),
    username: str(data.username),
    name: str(data.name),
    avatar: nullable(data.avatar, str),
    chainRootKeyId: nullable(data.chainRootKeyId, str),
  };
}

export function parseDeviceLinkRequest(value: unknown): DeviceLinkRequest {
  const data = obj(value);
  const status = oneOf(["PENDING", "LINKED", "EXPIRED"] as const)(data.status);
  const draft = status === "PENDING" ? obj(data.draft) : null;
  return {
    code: str(data.code),
    kind: data.kind === "PASSKEY" ? "PASSKEY" : "CLI",
    label: str(data.label),
    words: list(data.words, str),
    publicKey: str(data.publicKey),
    status,
    expiresAt: str(data.expiresAt),
    linkedAt: nullable(data.linkedAt, str),
    draft: draft && {
      ...signable(draft),
      chainSeq: num(draft.chainSeq),
      prevHash: str(draft.prevHash),
      userId: str(draft.userId),
      emptyChain: bool(draft.emptyChain),
    },
  };
}
