/**
 * HsuLab Connect API shapes (`hsulab-connect/api/openapi.yaml`, v1.0.0), written by hand:
 * the dashboard has no OpenAPI-to-TypeScript generator for a foreign contract yet, and adding
 * one (openapi-typescript) is a dependency decision. Fields marked GAP are not in the contract;
 * each is optional and listed as a contract gap in the handover, so the pages work (with less
 * detail) against the real server.
 */

export type Permission = "VIEW" | "FORWARD" | "SSH";
export type MachineKind = "PERSONAL" | "LAB";
export type Transport = "quic" | "tcp" | "ws";

/** GAP: display names from Connect's directory copy (P1), so the UI needs no Portal lookup. */
export type PersonRef = { id: string; username: string; name: string };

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
  /** GAP */
  owner?: PersonRef;
  /** GAP: the caller is a pinned signer (the detail derives it from `policy.signers`). */
  canSign?: boolean;
  /** GAP (D3): a lab machine listed to every member, shown with name and 請求存取 only. */
  discoverable?: boolean;
  /** In MachineDetail; GAP on the list. */
  latestVersion?: string | null;
  /** GAP: the caller's own grant, for 「剩 3 小時」 in 分享給我. */
  myGrantExpiresAt?: string | null;
  /** GAP: pending requests the caller may decide. */
  pendingRequests?: number;
  /** GAP: after an emergency Portal key rotation, the daemon reports it needs a re-pin. */
  portalKeyPin?: PortalKeyPinState;
};

export type PortalKeyPinState = { needed: boolean; since?: string };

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
  /** GAP */
  granteeName?: string;
  /** GAP: label of the bound device (「MacBook Air」). */
  deviceLabel?: string;
};

export type Service = {
  name: string;
  protocol: "TCP" | "HTTP" | "UDP";
  port: number;
  publicRoute: boolean;
  /** GAP: app routes attached to this service (from P1 machineRoutes). */
  routes?: { routeId: string; host: string }[];
  /** GAP (D10): the caller's mount preference; `PUT /me/mounts/…` sets it, nothing reads it. */
  mounted?: boolean;
  /** GAP: how many people may use it. */
  users?: number;
};

export type Inventory = {
  cpu?: { model?: string; cores?: number };
  memoryBytes?: number;
  gpus?: { name?: string; memoryBytes?: number }[];
  disks?: { mount: string; totalBytes?: number }[];
};

export type Signer = { userId: string; name: string; chainRootKeyId: string };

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

export type MachineDetail = Machine & {
  inventory: Inventory | null;
  addresses: string[];
  services: Service[];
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
  /** GAP: active reductions; the policy summary is the signed document without them. */
  reductions?: Reduction[];
  /** GAP: Windows OpenSSH lacks AuthorizedPrincipalsCommand (O4). */
  portalCertSupported?: boolean;
  /** GAP: when the relay last saw the control connection come up. */
  connectedAt?: string | null;
};

export type MetricsSample = {
  t: string;
  cpuPercent: number;
  memoryUsedBytes: number;
  gpus?: { utilizationPercent?: number; memoryUsedBytes?: number }[];
  disks?: { mount?: string; usedBytes?: number; totalBytes?: number }[];
  networkRxBytesPerSec?: number;
  networkTxBytesPerSec?: number;
};

export type CommandKind = "restart" | "update" | "remove";

export type DeletionPreview = {
  machineId: string;
  routes: { routeId: string; host: string; service: string }[];
  grants: Grant[];
  localAccounts: { username: string; homeBytes: number | null }[];
  /** GAP: open sessions that the deletion cuts. */
  openSessions?: number;
};

export type RequestStatus = "PENDING" | "APPROVED" | "DENIED" | "EXPIRED" | "CANCELLED";

export type AccessRequest = {
  id: string;
  machineId: string;
  requesterUserId: string;
  deviceKeyId?: string;
  /** The requesting device's key ID and label; the approver binds the grant to it. */
  requesterDevice: { keyId: string; label: string } | null;
  permissions: Permission[];
  sshAccounts: string[];
  durationSec: number | null;
  reason: string;
  status: RequestStatus;
  expiresAt: string;
  decidedAt: string | null;
  grantId: string | null;
  createdAt: string;
  /** GAP */
  requester?: PersonRef;
  /** GAP: the requester's chain root, which the grant must pin (S6). */
  requesterChainRootKeyId?: string;
  /** GAP */
  machineName?: string;
  /** GAP */
  decidedBy?: PersonRef;
  /** GAP: the grant's end time once approved. */
  grantExpiresAt?: string | null;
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
  /** The device-link envelopes from the chain root to this key (chain proof). */
  links: unknown[];
};

export type DeviceChain = { userId: string; chainRootKeyId: string; keys: DeviceKey[] };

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
  genesisDraft: { payload: string; challenge: string };
  /** GAP: the machine keys, so the page can show the machine words and sign the MACHINE link. */
  machineKey?: string;
  noiseKey?: string;
  /** GAP: when the code stops working, and where the machine asked from. */
  expiresAt?: string;
  hostname?: string;
  os?: string;
  requestIp?: string;
  createdAt?: string;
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
  grantId: string | null;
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
  /** `local_reset`: signed by the machine key (`sudo hsulab machine reset-lock`), 「本機重設」. */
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
