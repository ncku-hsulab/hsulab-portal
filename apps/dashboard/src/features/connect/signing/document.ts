import { UserFacingError } from "@/lib/errors";
import { fromBase64Url, hex, sameBytes, sha256, toBase64Url } from "./bytes";
import {
  canonicalBytes,
  canonicalize,
  isObject,
  parseStrict,
  type Json,
  type JsonObject,
} from "@/lib/connect-jcs";

/**
 * The client half of signing (PROTOCOL.md §3.3). The server hands out the next document
 * (`GET /machines/{id}/policy/draft`: the current policy with the next version, head and
 * issuedAt, and no changes of its own). Here we only check those bytes, apply the one change
 * the person asked for, canonicalize, and compute the WebAuthn challenge. The document's shape,
 * including the signer format (being changed to chain pins), stays the server's: unknown fields
 * pass through untouched and are named in the review, never dropped.
 */

export const POLICY_TYPE = "hsulab.machine-policy/1";

/** Anything the server asks the client to sign: base64url JCS bytes plus their challenge. */
export type Signable = { payload: string; challenge: string };

export type PolicyDraft = Signable & {
  machineId: string;
  version: number;
  prevHash: string;
};

export class SigningError extends UserFacingError {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const tampered = (detail: string) =>
  new SigningError(
    "draft_rejected",
    `入口收到的簽署內容不一致（${detail}），已停止。沒有任何變更。`,
  );

/** base64url(SHA-256(bytes)), the challenge and the head hash alike. */
export async function challengeOf(bytes: Uint8Array): Promise<string> {
  return toBase64Url(await sha256(bytes));
}

/**
 * Decodes a server document and proves it is what it says: canonical bytes, and the challenge
 * the server computed is SHA-256 of exactly those bytes.
 */
export async function openSignable(signable: Signable, type: string): Promise<JsonObject> {
  const { bytes, document } = openPayload(signable.payload);
  if ((await challengeOf(bytes)) !== signable.challenge) throw tampered("挑戰值不符");
  if (document.type !== type) throw tampered("文件類型不符");
  return document;
}

/** A base64url payload that must be one canonical JSON object. */
function openPayload(payload: string): { bytes: Uint8Array; document: JsonObject } {
  let bytes: Uint8Array;
  let document: Json;
  try {
    bytes = fromBase64Url(payload);
    document = parseStrict(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw tampered("無法解讀");
  }
  if (!sameBytes(canonicalBytes(document), bytes)) throw tampered("不是標準格式");
  if (!isObject(document)) throw tampered("文件類型不符");
  return { bytes, document };
}

/** Opens a policy draft and checks it continues the chain the server named. */
export async function openPolicyDraft(draft: PolicyDraft): Promise<JsonObject> {
  const document = await openSignable(draft, POLICY_TYPE);
  if (document.machineId !== draft.machineId) throw tampered("機器不符");
  if (document.version !== draft.version) throw tampered("版本不符");
  if (document.prevHash !== draft.prevHash) throw tampered("前一版不符");
  return document;
}

/** What the passkey signs: the canonical bytes and their challenge. */
export type SigningInput = {
  document: JsonObject;
  payload: string;
  challenge: string;
  challengeBytes: Uint8Array;
};

export async function signingInput(document: JsonObject): Promise<SigningInput> {
  const bytes = new TextEncoder().encode(canonicalize(document));
  const digest = await sha256(bytes);
  return {
    document,
    payload: toBase64Url(bytes),
    challenge: toBase64Url(digest),
    challengeBytes: digest,
  };
}

// ---------------------------------------------------------------------------------------------
// Changes to a machine policy. Each takes the draft and returns the next document.

export type Permission = "VIEW" | "FORWARD" | "SSH";
/** A user grantee pins the user's chain root (S6), so the server cannot swap their chain. */
export type Grantee = { type: "user" | "role"; id: string; chainRootKeyId?: string };

const granteeJson = (grantee: Grantee): JsonObject =>
  grantee.type === "user" && grantee.chainRootKeyId
    ? { type: "user", id: grantee.id, chainRootKeyId: grantee.chainRootKeyId }
    : { type: grantee.type, id: grantee.id };
export type GrantInput = {
  id: string;
  grantee: Grantee;
  permissions: Permission[];
  sshAccounts: string[];
  /** Key ID (`sha256:…`) of the device a temporary grant is bound to (Q2). */
  deviceKey?: string;
  /** `YYYY-MM-DDTHH:MM:SSZ`; absent means permanent. */
  expiresAt?: string;
};
export type ServiceInput = {
  name: string;
  protocol: "HTTP" | "TCP" | "UDP";
  port: number;
  publicRoute: boolean;
};
export type AccountMapEntry = { grantee: Grantee; accounts: string[] };

export type PolicyChange =
  | { kind: "add-grant"; grant: GrantInput }
  /**
   * What one person or role has: the grant with this ID as it is now, or a new one. `replaces`
   * names their other grants, which this one takes over.
   */
  | { kind: "set-grant"; grant: GrantInput; replaces?: readonly string[] }
  | { kind: "add-service"; service: ServiceInput }
  | { kind: "remove-service"; name: string }
  | { kind: "set-public-route"; name: string; value: boolean }
  | { kind: "set-ssh"; enabled: boolean }
  | { kind: "set-portal-cert"; enabled: boolean }
  | { kind: "set-admins"; tunnel: boolean; sshAccounts: string[] }
  /** Administrators' accounts other than root (root stays); `off` takes every account, root too (PROTOCOL.md 12.28). */
  | { kind: "set-admin-ssh"; accounts: string[]; off?: boolean }
  | { kind: "set-admin-root"; on: boolean }
  | { kind: "set-admin-forward"; on: boolean }
  | { kind: "set-shared-server"; enabled: boolean; groups: string[] }
  | { kind: "set-account-map"; accountMap: AccountMapEntry[] }
  | { kind: "set-ssh-account"; userId: string; accounts: string[] };

/** Policy timestamps are whole UTC seconds (pkg/policy/time.go). */
export const policyTime = (date: Date) => `${date.toISOString().slice(0, 19)}Z`;

const array = (document: JsonObject, key: string): Json[] => {
  const value = document[key];
  if (!Array.isArray(value)) throw tampered(`缺少 ${key}`);
  return value;
};
const object = (document: JsonObject, key: string): JsonObject => {
  const value = document[key];
  if (!isObject(value)) throw tampered(`缺少 ${key}`);
  return value;
};

/**
 * The local accounts one person logs in as with a HsuLab certificate. hsulabd reads them per chain
 * (`ssh.accountMap`, grantee `{user, id, chainRootKeyId}`) and, for a grant, keeps only the ones
 * the grant also names; so both are set together. The chains are the person's signer entry (an
 * owner or co-signer) and the grantee of each of their user grants. Empty `accounts` removes them.
 */
function setSshAccounts(next: JsonObject, userId: string, accounts: string[]) {
  const roots = new Set<string>();
  for (const signer of array(next, "signers"))
    if (isObject(signer) && signer.userId === userId && typeof signer.chainRootKeyId === "string")
      roots.add(signer.chainRootKeyId);
  for (const grant of array(next, "grants")) {
    if (!isObject(grant) || !isObject(grant.grantee)) continue;
    const grantee = grant.grantee;
    if (grantee.type !== "user" || grantee.id !== userId) continue;
    if (typeof grantee.chainRootKeyId === "string") roots.add(grantee.chainRootKeyId);
    if (Array.isArray(grant.permissions) && grant.permissions.includes("SSH"))
      grant.sshAccounts = [...accounts];
  }
  if (!roots.size)
    throw new SigningError(
      "grantee_no_chain",
      "這個人在這台機器上沒有 SSH 權限，所以沒有帳號可以設定。",
    );
  const ssh = object(next, "ssh");
  const kept = (Array.isArray(ssh.accountMap) ? ssh.accountMap : []).filter(
    (entry) =>
      !(
        isObject(entry) &&
        isObject(entry.grantee) &&
        entry.grantee.type === "user" &&
        entry.grantee.id === userId
      ),
  );
  if (accounts.length)
    for (const root of [...roots].sort())
      kept.push({
        grantee: { type: "user", id: userId, chainRootKeyId: root },
        accounts: [...accounts],
      });
  ssh.accountMap = kept;
}

/**
 * A grant's accounts go into the account map too, or certificate logins would refuse them.
 * `dropped`: accounts the person had through the grant before; they leave the map unless another
 * of their grants names them. A signer's own mapping does not come from a grant, so it stays.
 */
function mapGrantAccounts(
  next: JsonObject,
  grant: GrantInput,
  dropped: ReadonlySet<string> = new Set(),
) {
  const own = grant.grantee;
  if (dropped.size && !array(next, "signers").some((s) => isObject(s) && s.userId === own.id)) {
    const kept = new Set(
      array(next, "grants").flatMap((item) =>
        isObject(item) && isObject(item.grantee) && item.grantee.id === own.id
          ? strs(item.sshAccounts)
          : [],
      ),
    );
    const ssh = object(next, "ssh");
    ssh.accountMap = (Array.isArray(ssh.accountMap) ? ssh.accountMap : []).flatMap((entry) => {
      if (!isObject(entry) || !isObject(entry.grantee) || entry.grantee.id !== own.id)
        return [entry];
      const accounts = strs(entry.accounts).filter((a) => !dropped.has(a) || kept.has(a));
      return accounts.length ? [{ ...entry, accounts }] : [];
    });
  }
  const root = grant.grantee.chainRootKeyId;
  if (grant.grantee.type !== "user" || !root || !grant.permissions.includes("SSH")) return;
  if (!grant.sshAccounts.length) return;
  const ssh = object(next, "ssh");
  const map = Array.isArray(ssh.accountMap) ? ssh.accountMap : [];
  const entry = map.find(
    (item) =>
      isObject(item) &&
      isObject(item.grantee) &&
      item.grantee.type === "user" &&
      item.grantee.id === grant.grantee.id &&
      item.grantee.chainRootKeyId === root,
  );
  if (isObject(entry) && Array.isArray(entry.accounts)) {
    for (const account of grant.sshAccounts)
      if (!entry.accounts.includes(account)) entry.accounts.push(account);
  } else
    map.push({
      grantee: { type: "user", id: grant.grantee.id, chainRootKeyId: root },
      accounts: [...grant.sshAccounts],
    });
  ssh.accountMap = map;
}

function grantJson(grant: GrantInput): JsonObject {
  const out: JsonObject = {
    id: grant.id,
    grantee: granteeJson(grant.grantee),
    permissions: [...grant.permissions],
    sshAccounts: [...grant.sshAccounts],
  };
  if (grant.deviceKey) out.deviceKey = grant.deviceKey;
  if (grant.expiresAt) out.expiresAt = grant.expiresAt;
  return out;
}

/** The account the root control adds and removes (policy.RootAccount). */
export const ROOT = "root";

const strs = (value: Json | undefined): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

const str = (value: Json | undefined) => (typeof value === "string" ? value : "");
const noChain = () =>
  new SigningError(
    "grantee_no_chain",
    "對方還沒開啟簽署，所以還不能分享。對方可以在網頁的「帳號安全 › Passkey」開啟，或在電腦上執行 hsulab auth login。",
  );

/**
 * The draft without the grants that already ended. Connect's draft keeps them, and refuses the next
 * version for it (`grant_resurrected`, `grant_expired`). `revoked`: IDs stopped without a signature.
 */
export function withoutEnded(
  draft: JsonObject,
  revoked: ReadonlySet<string>,
  now = Date.now(),
): JsonObject {
  const grants = array(draft, "grants").filter(
    (grant) => !(isObject(grant) && isEndedGrant(grant, revoked, now)),
  );
  return grants.length === array(draft, "grants").length ? draft : { ...draft, grants };
}

export const isEndedGrant = (grant: JsonObject, revoked: ReadonlySet<string>, now: number) =>
  revoked.has(str(grant.id)) ||
  (typeof grant.expiresAt === "string" && Date.parse(grant.expiresAt) <= now);

/**
 * The document without SSH in a person's shares whose accounts were all removed (停用 SSH 登入,
 * unsigned). Connect's draft leaves such a share allowing SSH and naming no account, which the
 * machine reads as the person's own-name account: signing it as it is would bring the login back.
 */
export function withoutRemovedLogins(draft: JsonObject, removed: ReadonlySet<string>): JsonObject {
  const next = structuredClone(draft);
  for (const grant of array(next, "grants"))
    if (
      isObject(grant) &&
      isObject(grant.grantee) &&
      removed.has(str(grant.grantee.id)) &&
      !strs(grant.sshAccounts).length
    )
      grant.permissions = strs(grant.permissions).filter((item) => item !== "SSH");
  return next;
}

/** An administrator login needs SSH and HsuLab certificates on: they are turned on in the same version. */
function turnOnCertificateLogins(next: JsonObject) {
  const ssh = object(next, "ssh");
  ssh.enabled = true;
  ssh.portalCert = true;
}

export function applyChange(draft: JsonObject, change: PolicyChange): JsonObject {
  const next = structuredClone(draft);
  switch (change.kind) {
    case "add-grant":
      if (change.grant.grantee.type === "user" && !change.grant.grantee.chainRootKeyId)
        throw noChain();
      array(next, "grants").push(grantJson(change.grant));
      mapGrantAccounts(next, change.grant);
      break;
    case "set-grant": {
      const { grant, replaces = [] } = change;
      if (grant.grantee.type === "user" && !grant.grantee.chainRootKeyId) throw noChain();
      const old = array(next, "grants").filter(
        (item) => isObject(item) && (item.id === grant.id || replaces.includes(str(item.id))),
      );
      const at = array(next, "grants").findIndex((item) => old.includes(item));
      const others = array(next, "grants").filter((item) => !old.includes(item));
      others.splice(at < 0 ? others.length : at, 0, grantJson(grant));
      next.grants = others;
      mapGrantAccounts(
        next,
        grant,
        new Set(old.flatMap((item) => (isObject(item) ? strs(item.sshAccounts) : []))),
      );
      break;
    }
    case "add-service": {
      const services = array(next, "services");
      if (services.some((service) => isObject(service) && service.name === change.service.name))
        throw new SigningError("service_exists", `已有名為 ${change.service.name} 的服務。`);
      services.push({ ...change.service });
      break;
    }
    case "remove-service":
      next.services = array(next, "services").filter(
        (service) => !(isObject(service) && service.name === change.name),
      );
      break;
    case "set-public-route":
      for (const service of array(next, "services"))
        if (isObject(service) && service.name === change.name) service.publicRoute = change.value;
      break;
    case "set-ssh":
      object(next, "ssh").enabled = change.enabled;
      break;
    case "set-portal-cert":
      object(next, "ssh").portalCert = change.enabled;
      break;
    case "set-admins":
      next.adminsAllowed = { tunnel: change.tunnel, sshAccounts: [...change.sshAccounts] };
      break;
    case "set-admin-ssh": {
      // policy.SetAdminAccounts; `off` is 「關閉管理員 SSH」, root included.
      const admins = object(next, "adminsAllowed");
      const accounts = change.off
        ? []
        : [...new Set(change.accounts.filter((account) => account !== ROOT))];
      const root = !change.off && strs(admins.sshAccounts).includes(ROOT);
      admins.sshAccounts = root ? [...accounts, ROOT] : accounts;
      if (accounts.length > 0) turnOnCertificateLogins(next);
      break;
    }
    case "set-admin-root": {
      // policy.SetAdminRoot: the other accounts stay.
      const admins = object(next, "adminsAllowed");
      const others = strs(admins.sshAccounts).filter((account) => account !== ROOT);
      admins.sshAccounts = change.on ? [...others, ROOT] : others;
      if (change.on) turnOnCertificateLogins(next);
      break;
    }
    case "set-admin-forward":
      object(next, "adminsAllowed").tunnel = change.on;
      break;
    case "set-shared-server":
      object(next, "ssh").sharedServer = { enabled: change.enabled, groups: [...change.groups] };
      break;
    case "set-ssh-account":
      setSshAccounts(next, change.userId, change.accounts);
      break;
    case "set-account-map":
      object(next, "ssh").accountMap = change.accountMap.map((entry) => ({
        grantee: granteeJson(entry.grantee),
        accounts: [...entry.accounts],
      }));
      break;
  }
  return next;
}

// ---------------------------------------------------------------------------------------------
// Documents the dashboard writes itself (no server draft): it is the signer's own statement, and
// the daemon checks it against its signed policy before acting on it.

export const REMOVAL_TYPE = "hsulab.account-removal/1";
export const LINK_TYPE = "hsulab.device-link/1";

/** `hsulab.account-removal/1`: a single-use `removalId`, at most 32 accounts, fresh for 24 h. */
export function accountRemovalDocument(
  machineId: string,
  accounts: { username: string; removeHome: boolean }[],
  { removalId = crypto.randomUUID(), now = new Date() }: { removalId?: string; now?: Date } = {},
): JsonObject {
  if (accounts.length < 1 || accounts.length > 32)
    throw new SigningError("removal_invalid", "一次可以刪除 1 到 32 個帳號。");
  return {
    type: REMOVAL_TYPE,
    removalId,
    machineId,
    accounts: accounts.map((account) => ({
      username: account.username,
      removeHome: account.removeHome,
    })),
    issuedAt: policyTime(now),
  };
}

export const APPROVAL_TYPE = "hsulab.enrollment-approval/1";
export const CHAIN_ROOT_TYPE = "hsulab.chain-root/1";

/** Where the next link of a chain goes: its length and the hash of its last entry. */
export type ChainHead = { userId: string; chainSeq: number; prevHash: string };

/** A stored chain envelope, as Connect returns it with each key (`links`). */
type StoredEnvelope = { payload: string; signatures?: unknown[] };

/**
 * One entry of a device chain, read from its stored envelope (PROTOCOL.md 12.1a):
 * - `hsulab.chain-root/1` at position 0, a passkey root. The implicit form (no `issuedAt`, no
 *   signature) leaves the head empty; the signed form's head is the hash of its payload.
 * - `hsulab.device-link/1`, whose head is the hash of its payload.
 * - `hsulab.enrollment-approval/1`, a MACHINE entry: the head is the hash of the embedded
 *   MACHINE link (JCS), not of the bundle.
 */
async function chainEntry(userId: string, envelope: StoredEnvelope) {
  const { bytes, document } = openPayload(envelope.payload);
  if (document.type === CHAIN_ROOT_TYPE) {
    if (document.userId !== userId) throw tampered("鏈不符");
    const signed = typeof document.issuedAt === "string";
    return {
      chainSeq: 0,
      prevHash: "",
      hash: signed ? await challengeOf(bytes) : "",
      keyId: await keyIdOfDocument(document.publicKey),
    };
  }
  const link =
    document.type === APPROVAL_TYPE && isObject(document.machineLink)
      ? document.machineLink
      : document.type === LINK_TYPE
        ? document
        : null;
  if (!link || link.type !== LINK_TYPE) throw tampered("文件類型不符");
  if (link.userId !== userId || typeof link.chainSeq !== "number") throw tampered("鏈不符");
  if (document.type === APPROVAL_TYPE && link.kind !== "MACHINE") throw tampered("鏈不符");
  const newKey = isObject(link.newKey) ? link.newKey : {};
  return {
    chainSeq: link.chainSeq,
    prevHash: typeof link.prevHash === "string" ? link.prevHash : null,
    hash: await challengeOf(link === document ? bytes : canonicalBytes(link)),
    keyId: typeof newKey.keyId === "string" ? newKey.keyId : "",
  };
}

async function keyIdOfDocument(publicKey: Json | undefined) {
  if (typeof publicKey !== "string") throw tampered("鏈不符");
  try {
    return `sha256:${hex(await sha256(fromBase64Url(publicKey)))}`;
  } catch {
    throw tampered("鏈不符");
  }
}

const byteLength = (value: Json | undefined) => {
  try {
    return typeof value === "string" ? fromBase64Url(value).length : -1;
  } catch {
    return -1;
  }
};

/** The whole chain, replayed: its head, its key IDs, and its envelopes in `chainSeq` order. */
export type OwnerChain = { head: ChainHead; keyIds: Set<string>; links: StoredEnvelope[] };

/**
 * Replays a person's chain from the envelopes Connect returns with each key (root to key).
 * Every entry must continue the one before it, so a gap or a fork stops here. The envelopes are
 * what approvals carry in `chains`: the complete owner chain, sorted by `chainSeq` (T-B6).
 */
export async function ownerChain(userId: string, links: StoredEnvelope[]): Promise<OwnerChain> {
  const bySeq = new Map<number, StoredEnvelope & Awaited<ReturnType<typeof chainEntry>>>();
  for (const envelope of links) {
    const entry = await chainEntry(userId, envelope);
    const known = bySeq.get(entry.chainSeq);
    if (known && known.payload !== envelope.payload) throw tampered("鏈分岔");
    bySeq.set(entry.chainSeq, { ...entry, ...envelope });
  }
  let prevHash = "";
  const ordered: StoredEnvelope[] = [];
  const keyIds = new Set<string>();
  for (let seq = 0; seq < bySeq.size; seq++) {
    const entry = bySeq.get(seq);
    // A passkey root has no predecessor; every other entry names the head before it.
    if (!entry || (entry.prevHash !== null && entry.prevHash !== prevHash))
      throw tampered("鏈不連續");
    if (entry.prevHash === null && seq !== 0) throw tampered("鏈不連續");
    prevHash = entry.hash;
    keyIds.add(entry.keyId);
    ordered.push({ payload: entry.payload, signatures: entry.signatures ?? [] });
  }
  return { head: { userId, chainSeq: bySeq.size, prevHash }, keyIds, links: ordered };
}

export async function chainHead(userId: string, links: StoredEnvelope[]): Promise<ChainHead> {
  return (await ownerChain(userId, links)).head;
}

/** What the person compares and signs at a method-A approval (T-B5). */
export type OpenedApproval = { genesis: JsonObject; machineLink: JsonObject; machineKey: string };

/**
 * Opens the server's `approvalDraft` (an unsigned `hsulab.enrollment-approval/1`) and checks
 * every rule the verifier applies that does not need the signature: the genesis is version 1 of
 * this machine, owned by the approver, pinning exactly the signers shown, and naming the machine
 * and Noise keys of the embedded MACHINE link; that link sits at the approver's chain head.
 */
export async function openApprovalDraft(
  draft: Signable,
  expected: {
    machineId: string;
    ownerId: string;
    kind: string;
    signers: { userId: string; chainRootKeyId: string }[];
    chain: Pick<OwnerChain, "head" | "keyIds">;
  },
): Promise<OpenedApproval> {
  const bundle = await openSignable(draft, APPROVAL_TYPE);
  const { genesis, machineLink: link } = bundle;
  if (Object.keys(bundle).length !== 3 || !isObject(genesis) || !isObject(link))
    throw tampered("加入內容不完整");
  const newKey = isObject(link.newKey) ? link.newKey : {};
  const machineKey = typeof newKey.publicKey === "string" ? newKey.publicKey : "";
  const noiseKey = typeof link.noiseKey === "string" ? link.noiseKey : "";
  const [machineKeyId, noiseKeyId] = await Promise.all([
    keyIdOfDocument(machineKey),
    keyIdOfDocument(noiseKey),
  ]);
  const { head } = expected.chain;
  if (
    link.type !== LINK_TYPE ||
    link.kind !== "MACHINE" ||
    link.userId !== expected.ownerId ||
    link.chainSeq !== head.chainSeq ||
    link.prevHash !== head.prevHash ||
    newKey.type !== "ed25519" ||
    newKey.keyId !== machineKeyId ||
    byteLength(noiseKey) !== 32 ||
    expected.chain.keyIds.has(machineKeyId)
  )
    throw tampered("機器連結不符");
  const pinned = Array.isArray(genesis.signers) ? genesis.signers.filter(isObject) : [];
  const lines = new Set(pinned.map((signer) => `${signer.userId} ${signer.chainRootKeyId}`));
  const shown = new Set(expected.signers.map((s) => `${s.userId} ${s.chainRootKeyId}`));
  if (
    genesis.type !== POLICY_TYPE ||
    genesis.version !== 1 ||
    genesis.prevHash !== "" ||
    genesis.machineId !== expected.machineId ||
    genesis.ownerUserId !== expected.ownerId ||
    genesis.kind !== expected.kind ||
    genesis.machineKeyId !== machineKeyId ||
    genesis.noiseKeyId !== noiseKeyId ||
    lines.size !== pinned.length ||
    lines.size !== shown.size ||
    [...lines].some((line) => !shown.has(line))
  )
    throw tampered("加入內容不一致");
  return { genesis, machineLink: link, machineKey };
}

/** The bundle signed once: the (adjusted) genesis and the MACHINE link, embedded as objects. */
export const approvalBundle = (genesis: JsonObject, machineLink: JsonObject): JsonObject => ({
  type: APPROVAL_TYPE,
  genesis,
  machineLink,
});

/** The head of version 1: the hash of the embedded genesis (JCS), as later versions name it. */
export const genesisHeadHash = (genesis: JsonObject) => challengeOf(canonicalBytes(genesis));

/** `GET /device-link-requests/{code}` draft: the link Connect computed for a pending key. */
export type DeviceLinkDraft = Signable & {
  chainSeq: number;
  prevHash: string;
  userId: string;
  emptyChain: boolean;
};

/**
 * The pending device link is exactly what the request names (PK-1): this person, the key whose
 * words were compared, a CLI key with its Noise key, at the chain head. On an empty chain it is
 * link 1 after an implicit passkey root, with an empty `prevHash`.
 */
export async function openDeviceLinkDraft(
  draft: DeviceLinkDraft,
  expected: { userId: string; publicKey: string; head: ChainHead | null },
): Promise<JsonObject> {
  const link = await openSignable(draft, LINK_TYPE);
  const newKey = isObject(link.newKey) ? link.newKey : {};
  const position = expected.head
    ? { chainSeq: expected.head.chainSeq, prevHash: expected.head.prevHash }
    : { chainSeq: 1, prevHash: "" };
  if (
    draft.emptyChain !== (expected.head === null) ||
    draft.userId !== expected.userId ||
    link.userId !== expected.userId ||
    link.chainSeq !== draft.chainSeq ||
    link.prevHash !== draft.prevHash ||
    link.chainSeq !== position.chainSeq ||
    link.prevHash !== position.prevHash ||
    (link.kind !== undefined && link.kind !== "CLI") ||
    newKey.type !== "ed25519" ||
    newKey.publicKey !== expected.publicKey ||
    newKey.keyId !== (await keyIdOfDocument(expected.publicKey)) ||
    byteLength(link.noiseKey) !== 32
  )
    throw tampered("裝置連結不符");
  return link;
}

/**
 * `hsulab.chain-root/1`, signed by the passkey it names: the root of a new chain from 簽名裝置.
 * It names its user so a captured root cannot root another account (PK-1 follow-ups); Connect
 * accepts it within CONNECT_PASSKEY_ISSUED_WINDOW_MS of `issuedAt`.
 */
export function chainRootDocument(
  userId: string,
  passkey: { credentialId: string; publicKey: string },
  now = new Date(),
): JsonObject {
  return {
    type: CHAIN_ROOT_TYPE,
    userId,
    credentialId: passkey.credentialId,
    publicKey: passkey.publicKey,
    issuedAt: policyTime(now),
  };
}

/** `hsulab.device-link/1` of kind MACHINE: the machine key and its Noise key, in the owner's chain. */
export async function machineLinkDocument(
  head: ChainHead,
  machine: { name: string; publicKey: string; noiseKey: string },
): Promise<JsonObject> {
  const keyId = `sha256:${hex(await sha256(fromBase64Url(machine.publicKey)))}`;
  return {
    type: LINK_TYPE,
    kind: "MACHINE",
    userId: head.userId,
    chainSeq: head.chainSeq,
    prevHash: head.prevHash,
    newKey: { keyId, type: "ed25519", publicKey: machine.publicKey, label: machine.name },
    noiseKey: machine.noiseKey,
    label: machine.name,
  };
}

/** The `version` of a signed policy payload (to follow its acknowledgement). */
export function versionOf(payload: string): number {
  const document = parseStrict(new TextDecoder().decode(fromBase64Url(payload)));
  return isObject(document) && typeof document.version === "number" ? document.version : 0;
}
