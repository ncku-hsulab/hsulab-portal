/**
 * HsuLab Connect API shapes (`hsulab-connect/api/openapi.yaml`, v1.0.0), written by hand:
 * the dashboard has no OpenAPI-to-TypeScript generator for a foreign contract yet, and adding
 * one (openapi-typescript) is a dependency decision. Fields marked GAP are not in the contract;
 * each is optional and listed as a contract gap in the handover, so the pages work (with less
 * detail) against the real server.
 */

export type Permission = "VIEW" | "FORWARD" | "SSH";
export type MachineKind = "PERSONAL" | "LAB";
export type Transport = "quic" | "tcp" | "ws" | "ws-tunnel";

export type Machine = {
  id: string;
  name: string;
  kind: MachineKind;
  ownerUserId?: string;
  hostname: string | null;
  os: string | null;
  arch: string | null;
  daemonVersion: string | null;
  online: boolean;
  transport: Transport | null;
  lastOnlineAt: string | null;
  policyVersion: number;
  disabled?: boolean;
  mine: boolean;
  permissions: Permission[];
  /** `GET /machines/by-name` when the name is an old alias (D9). */
  redirectedFrom?: string;
  /** Full views only (absent on the request-only lab listing, D3): the owner's display name. */
  ownerName?: string;
  /** Full views only: the owner's Portal username (the same-name local account); "" when unknown. */
  ownerUsername?: string;
  /** Full views only: the caller's chain is a pinned signer of the current policy. */
  canSign?: boolean;
  /** GAP (D3): a lab machine listed to every member, shown with name and 請求存取 only. */
  discoverable?: boolean;
  /** In MachineDetail; GAP on the list. */
  latestVersion?: string | null;
  /** Full views only: expiry of the grant the caller uses; null when permanent or none. */
  myGrantExpiresAt?: string | null;
  /** Full views only: pending, unexpired requests the caller may decide. */
  pendingRequestCount?: number;
};

export type Grantee = { type: "user" | "role"; id: string; chainRootKeyId?: string };

export type Grant = {
  id: string;
  grantee: Grantee;
  permissions: Permission[];
  sshAccounts: string[];
  deviceKeyId: string | null;
  expiresAt: string | null;
  policyVersion: number;
  requestId: string | null;
  revokedAt: string | null;
  createdAt: string;
  /** The person's display name, or the role's name. */
  granteeName?: string;
  /** The person's Portal username (the same-name local account); "" for roles or when unknown. */
  granteeUsername?: string;
  /** Label of the bound device (「MacBook Air」); null for grants without a device. */
  deviceLabel: string | null;
};

export type Service = {
  name: string;
  protocol: "TCP" | "HTTP" | "UDP";
  port: number;
  publicRoute: boolean;
};

/** `ServiceView` (MachineDetail): a service with its routes, users and the caller's mount. */
export type ServiceView = Service & {
  /** Public app routes attached to it. */
  routes: { routeId: string; host: string }[];
  /** People with an active grant on the machine (per machine in v1: grants are not per service). */
  users: number;
  /** The caller's mount preference (D10, `PUT /me/mounts`); null when never set. */
  mounted: boolean | null;
};

/**
 * `Inventory`: the machine's hardware as hsulabd read it. A fact it could not read is absent,
 * never zero or a placeholder (PROTOCOL.md 8.6).
 */
export type Inventory = {
  cpu?: {
    vendor?: string;
    model?: string;
    /** Physical cores. */
    cores?: number;
    /** Logical processors. */
    threads?: number;
    baseHz?: number;
    maxHz?: number;
  };
  memory?: { totalBytes?: number; type?: string; speedMTs?: number };
  system?: { vendor?: string; model?: string };
  /** In the order of MetricsSample.gpus. */
  gpus: { vendor?: string; model?: string; memoryBytes?: number; driverVersion?: string }[];
  drives: { model?: string; sizeBytes?: number; kind?: "nvme" | "ssd" | "hdd" }[];
  interfaces: { name: string; kind?: "ethernet" | "wifi" | "other"; speedMbps?: number }[];
  /** Mounted filesystems. */
  disks: { mount: string; totalBytes?: number }[];
};

export type Signer = {
  userId: string;
  name: string;
  /** Portal username (the same-name local account); "" when unknown. */
  username: string;
  chainRootKeyId: string;
};

/** `MachinePolicySummary`: the current signed policy, decoded by Connect. */
export type PolicySettings = {
  ssh: {
    enabled: boolean;
    portalCert: boolean;
    accountMap: { grantee: Grantee; accounts: string[] }[];
    sharedServer: { enabled: boolean; groups: string[] };
  };
  adminsAllowed: { tunnel: boolean; sshAccounts: string[] };
  ownerAnyPort: boolean;
  signers: Signer[];
};

export type ReductionKind =
  | "disable_ssh"
  | "disable_portal_cert"
  | "remove_service"
  | "unpublish_route"
  | "disable_admins"
  | "disable_shared_server"
  | "remove_grantee_account";

export type Reduction = {
  id: string;
  machineId: string;
  kind: ReductionKind;
  target: string;
  serverTime: string;
  seq: number;
};

export type RouteHealth = {
  routeId: string;
  health: "UNSPECIFIED" | "OK" | "SERVICE_DOWN" | "PORT_NOT_LISTENING";
  reportedAt: string;
};

/** `sshLogin`: the accounts the caller's HsuLab certificate would carry here. */
export type SshLogin = {
  /** Empty: the caller cannot log in with a certificate. */
  accounts: string[];
  /** No explicit mapping: the account is the caller's Portal username. */
  sameNameDefault: boolean;
};

/** `sshd`: what hsulabd last reported about OpenSSH on the machine. */
export type SshdStatus = {
  listening: boolean;
  hostKeys: boolean;
  /** Mapped accounts: all of them for the owner and admins, else only the caller's. */
  accounts: { username: string; exists: boolean; system: boolean }[];
  /**
   * The machine's ordinary login accounts (usernames, sorted). Null when hsulabd did not list them (an
   * older daemon) or the caller does not manage the machine: only the owner, a signer and a lab administrator
   * see it. A convenience for choosing an account, never an authorization.
   */
  loginAccounts: string[] | null;
  /**
   * Whether the machine's sshd lets root log in (`sshd -T` PermitRootLogin, PROTOCOL.md 12.28). Null when sshd is
   * not listening or `sshd -T` failed: root for administrators is then not offered.
   */
  rootLogin: "allowed" | "refused" | null;
  reportedAt: string | null;
};

/** `sshLogins`: one source of the caller's SSH access and its accounts (PROTOCOL.md 12.28). */
export type SshLoginSource = {
  source: "owner" | "grant" | "admin";
  /** `owner`, `admin` or the grant's ID: what a tunnel names. */
  grantId: string;
  accounts: string[];
  sameNameDefault: boolean;
};

/**
 * `adminAccess`: what every current Portal administrator may do here, read from the signed policy (PROTOCOL.md
 * 12.28). `accounts` exclude root; `root` is its own control; `forward` is adminsAllowed.tunnel.
 */
export type AdminAccess = {
  sshEnabled: boolean;
  portalCert: boolean;
  accounts: string[];
  root: boolean;
  forward: boolean;
  rootLogin: "allowed" | "refused" | null;
};

export type MachineDetail = Machine & {
  inventory: Inventory | null;
  /** Null when the caller has no SSH access. */
  sshLogin: SshLogin | null;
  /** Every source of the caller's SSH access; empty without any. */
  sshLogins: SshLoginSource[];
  /** Null in limited views and before a policy is stored. */
  adminAccess: AdminAccess | null;
  /** Null until the machine's first report. */
  sshd: SshdStatus | null;
  addresses: string[];
  services: ServiceView[];
  grants: Grant[];
  pendingCommand: { id: string; kind: CommandKind; createdAt?: string } | null;
  /** Null while no policy is stored. */
  policy: PolicySettings | null;
  machineKey?: string;
  machineKeyId?: string;
  noiseKey?: string | null;
  autoUpdate?: boolean;
  /** The last version the daemon acknowledged (PolicyResult): 「已生效」. */
  appliedPolicyVersion: number | null;
  /** One global relay heartbeat (T-B2). */
  relayHealthy: boolean;
  networkRxBytesPerSec: number | null;
  networkTxBytesPerSec: number | null;
  /** `owner`, `admin`, the caller's grant ID, or null. */
  grantId: string | null;
  routeHealth: RouteHealth[];
  /** Active reductions, oldest first; the policy summary is the signed document without them. */
  reductions: Reduction[];
  /** GAP: Windows OpenSSH lacks AuthorizedPrincipalsCommand (O4). */
  portalCertSupported?: boolean;
  /** GAP: when the relay last saw the control connection come up. */
  connectedAt?: string | null;
  /** What the caller may do here (PROTOCOL.md 12.1b). Empty when the caller has no access. */
  capabilities: Capability[];
  /** Who controls the machine now; null in limited views. */
  authority: Authority | null;
  /** The open change of authority, without its document; null in limited views. */
  pendingAuthorityChange: AuthorityChange | null;
};

/** `view_all` full view; `reduce` reduce access, commands, delete; `sign` a current signer; `approve` decide requests; `handover` change authority. */
export type Capability = "view_all" | "reduce" | "sign" | "approve" | "handover";

/** A personal machine's owner (`user`) or the laboratory (`lab`). */
export type Authority = { type: "user" | "lab"; userId: string };

export type AuthorityTarget = { type: "user" | "lab"; userId?: string; username?: string };

export type AuthorityChangeStatus =
  | "PENDING_ACCEPTANCE"
  | "PENDING_SIGNATURE"
  | "APPLIED"
  | "DECLINED"
  | "CANCELED";

/** `AuthorityChange` (openapi): an offer or a handover on its way; `payload` is set in the detail views. */
export type AuthorityChange = {
  id: string;
  machineId: string;
  status: AuthorityChangeStatus;
  previousOwner: "keep" | "remove";
  target: AuthorityTarget;
  proposedBy: { userId: string; name?: string; username?: string };
  version: number;
  prevHash: string;
  offerHash: string;
  stale: boolean;
  /** base64url of the document: the offer before acceptance, the final version after it. */
  payload: string | null;
  /** SHA-256 of `payload`: what a current signer signs over. */
  challenge?: string;
  createdAt: string;
  updatedAt: string;
  appliedVersion?: number | null;
  /** Only in GET /me/authority-changes. */
  machineName?: string;
};

export type MetricsSample = {
  t: string;
  cpuPercent: number;
  memoryUsedBytes: number;
  gpus?: {
    utilizationPercent?: number;
    memoryUsedBytes?: number;
    /** Absent when the GPU does not report it (a vGPU's [N/A]), like power and clock. */
    temperatureCelsius?: number;
    powerWatts?: number;
    powerLimitWatts?: number;
    smClockMhz?: number;
  }[];
  disks?: { mount?: string; usedBytes?: number; totalBytes?: number }[];
  networkRxBytesPerSec?: number;
  networkTxBytesPerSec?: number;
  /** Protocol v0.4.1: absent when unknown (Windows load, an older daemon), never 0. */
  load1?: number;
  load5?: number;
  load15?: number;
  swapUsedBytes?: number;
  /** 0 when the machine has no swap. */
  swapTotalBytes?: number;
  /** Reclaimable file cache (Linux buff/cache, macOS file-backed pages). */
  memoryCacheBytes?: number;
  /** Busiest first, at most 8; idle interfaces are left out. Absent from older daemons. */
  interfaces?: { name: string; rxBytesPerSec: number; txBytesPerSec: number }[];
};

export type CommandKind = "restart" | "update" | "remove";

export type DeletionPreview = {
  machineId: string;
  routes: { routeId: string; host: string; service: string }[];
  grants: Grant[];
  localAccounts: { username: string; homeBytes: number | null }[];
  /** The daemon is connected now; an offline machine can only queue its account removal. */
  online: boolean;
  /** Last time the machine was seen online; null when never. */
  lastSeenAt: string | null;
  /** GAP: open sessions that the deletion cuts. */
  openSessions?: number;
};

export type RequestStatus = "PENDING" | "APPROVED" | "DENIED" | "EXPIRED" | "CANCELLED";

/** `AccessRequest.requesterDevice`: the requester's CLI or machine key, as Connect stores it. */
export type RequesterDevice = {
  /** `sha256:` + hex of the raw public key: the grant's `deviceKey`. */
  keyId: string;
  /** base64url raw Ed25519 public key (32 bytes). */
  publicKey: string;
  /** Six EFF words, space separated, over the public key (as machine words). */
  words: string;
  /** The device's name. */
  label: string;
};

export type AccessRequest = {
  id: string;
  machineId: string;
  requesterUserId: string;
  deviceKeyId?: string;
  /**
   * The device key the request names (PROTOCOL.md 12.1a BE-1). The approval's grant must bind
   * exactly this key; null only when the key was removed.
   */
  requesterDevice: RequesterDevice | null;
  /** End of the grant an approved request created; null while undecided and for a permanent grant. */
  grantEndsAt: string | null;
  permissions: Permission[];
  sshAccounts: string[];
  durationSec: number | null;
  reason: string;
  status: RequestStatus;
  expiresAt: string;
  decidedAt: string | null;
  grantId: string | null;
  createdAt: string;
  /** The requester's display name (username when none). */
  requesterName?: string;
  /** The requester's chain root: the grant the approval adds pins it (S6). */
  requesterChainRootKeyId: string | null;
  machineName?: string;
  /** The approver's or denier's display name, once decided. */
  decidedByName: string | null;
};

export type DeviceKey = {
  id: string;
  kind: "CLI" | "PASSKEY" | "MACHINE";
  label: string;
  chainSeq: number;
  publicKey: string;
  signedById: string | null;
  revokedAt: string | null;
  createdAt: string;
  /** WebAuthn credential ID (base64url) of a passkey, to pick the signing key. */
  credentialId: string | null;
  /**
   * How many of the chain's links, from the root, prove this key as a signer (Connect PROTOCOL.md
   * 12.27). 0 where Connect does not list it (enrollment results).
   */
  proofLength: number;
};

/** A browser that the sign-in Passkey authorized to sign (PROTOCOL.md 12.3); not a chain member. */
export type SessionKey = {
  id: string;
  keyId: string;
  label: string;
  issuedAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  /** Registered by this browser's sign-in. */
  current: boolean;
};
export type DeviceChain = {
  userId: string;
  chainRootKeyId: string;
  /** The chain once, root first: each entry's payload and signatures (Connect PROTOCOL.md 12.27). */
  links: { payload: string; signatures?: unknown[] }[];
  keys: DeviceKey[];
  sessionKeys: SessionKey[];
  /**
   * Keys revoked in any generation (Connect v0.1.10+). Relays and daemons refuse them by key ID, so they
   * never sign again: a Passkey listed here is 已停止簽署 for good. Empty on an older Connect.
   */
  retiredKeyIds: string[];
};

/** `DeviceKeyGrant`: a still-active grant bound to a key or introduced by it. */
export type KeyGrant = {
  grantId: string;
  machineId: string;
  machineName: string;
  granteeName: string;
  permissions: Permission[];
  sshAccounts: string[];
  expiresAt: string | null;
  relation: "bound" | "signed";
};

/** A machine whose newest connection rules one of the keys being revoked signed. */
export type SignedConnection = { machineId: string; name: string };

export type RevokePreview = {
  keyId: string;
  approvedDevices: DeviceKey[];
  grants: { id: string; machineId: string; expiresAt: string | null; introducedByKeyId: string }[];
};

/** `GET /enrollments/by-code/{userCode}`: a method-A enrollment, before signing. */
export type EnrollmentPreview = {
  machineId: string;
  name: string;
  kind: MachineKind;
  joinTokenFixesKind: boolean;
  signers: Signer[];
  signerChainFingerprint: string;
  signerChainWords: string;
  /** The unsigned `hsulab.enrollment-approval/1` bundle (genesis and MACHINE link), T-B5. */
  approvalDraft: { payload: string; challenge: string };
  /** GAP: when the code stops working. */
  expiresAt?: string;
  /** The machine's own words (not verified), and the address Connect saw. */
  hostname?: string;
  os?: string;
  requestIp?: string;
};

/** `EnrollmentApproval`: the machine detail plus the words to compare on the terminal. */
export type EnrollmentApproval = MachineDetail & {
  machineId: string;
  machineWords: string;
  signers: Signer[];
  signerChainFingerprint: string;
  signerChainWords: string;
};

/** `ActivitySession`: one relayed session, newest first. */
export type ActivityEvent = {
  id: string;
  at: string;
  kind: string;
  person: string;
  service: string | null;
  /** The device key ID. */
  device: string | null;
  /** Label of the device the session used. */
  deviceLabel: string | null;
  grantId: string | null;
  /** The local account of an SSH session, when the tunnel named it (PROTOCOL.md 12.28). */
  account: string | null;
  durationSec: number | null;
  bytesIn: number;
  bytesOut: number;
};

/** `MachineAccount`: accounts hsulabd created in shared-server mode. */
export type LocalAccount = {
  username: string;
  createdFor: string;
  createdForUserId: string;
  createdAt: string;
  homeBytes: number | null;
  groups: string[];
};

/** `PolicyHistoryItem` (簽署紀錄). */
export type PolicyVersion = {
  version: number;
  signedAt: string;
  signerName: string | null;
  signerDevice: string | null;
  /** `local_reset`: signed by the machine key (`hsulab connect machine reset-lock`), 「本機重設」. */
  source: "signed" | "local_reset";
  summary: string | null;
  headHash: string;
};

export type AccountRemovalStatus = {
  removalId: string;
  documentHash: string;
  status: "queued" | "succeeded" | "failed" | "expired";
  errorCode: string | null;
  queuedAt: string;
  expiresAt: string;
  resultAt: string | null;
  /** On the POST answer only. */
  online?: boolean;
};

export type AccountConfirmation = {
  id: string;
  account: string;
  status: "pending" | "approved" | "created" | "failed" | "expired";
  code: string | null;
  expiresAt: string;
  resultAt: string | null;
};

/** `Person` from `GET /people`. */
export type Person = {
  id: string;
  username: string;
  name: string;
  avatar: string | null;
  chainRootKeyId: string | null;
};
export type RoleHit = { id: string; name: string };

/** `DeleteMachineRequest` options when the machine has local accounts (T-B6). */
export type DeleteOptions = { accountRemovalId?: string; accounts?: "keep" | "queue" };

/** `GET /device-link-requests/{code}`: a CLI key waiting for a signature (PK-1). */
export type DeviceLinkRequest = {
  code: string;
  /** CLI: a computer's key. PASSKEY: a Passkey another signing device approves. */
  kind: "CLI" | "PASSKEY";
  label: string;
  words: string[];
  publicKey: string;
  status: "PENDING" | "LINKED" | "EXPIRED";
  expiresAt: string;
  linkedAt: string | null;
  /** While pending: the link to sign, byte for byte. */
  draft: {
    payload: string;
    challenge: string;
    chainSeq: number;
    prevHash: string;
    userId: string;
    emptyChain: boolean;
  } | null;
};
