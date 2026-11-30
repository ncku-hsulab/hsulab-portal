import { UserFacingError } from "@/lib/errors";
import { fromBase64Url, hex, sameBytes, sha256, toBase64Url } from "./bytes";
import {
  canonicalBytes,
  canonicalize,
  isObject,
  parseStrict,
  type Json,
  type JsonObject,
} from "./jcs";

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
  let bytes: Uint8Array;
  let text: string;
  let document: Json;
  try {
    bytes = fromBase64Url(signable.payload);
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    document = parseStrict(text);
  } catch {
    throw tampered("無法解讀");
  }
  if (!sameBytes(canonicalBytes(document), bytes)) throw tampered("不是標準格式");
  if ((await challengeOf(bytes)) !== signable.challenge) throw tampered("挑戰值不符");
  if (!isObject(document) || document.type !== type) throw tampered("文件類型不符");
  return document;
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
  | { kind: "add-service"; service: ServiceInput }
  | { kind: "remove-service"; name: string }
  | { kind: "set-public-route"; name: string; value: boolean }
  | { kind: "set-ssh"; enabled: boolean }
  | { kind: "set-portal-cert"; enabled: boolean }
  | { kind: "set-admins"; tunnel: boolean; sshAccounts: string[] }
  | { kind: "set-shared-server"; enabled: boolean; groups: string[] }
  | { kind: "set-account-map"; accountMap: AccountMapEntry[] };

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

export function applyChange(draft: JsonObject, change: PolicyChange): JsonObject {
  const next = structuredClone(draft);
  switch (change.kind) {
    case "add-grant":
      if (change.grant.grantee.type === "user" && !change.grant.grantee.chainRootKeyId)
        throw new SigningError(
          "grantee_no_chain",
          "對方還沒有簽名裝置，無法分享。請對方先執行 hsulab auth login。",
        );
      array(next, "grants").push(grantJson(change.grant));
      break;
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
    case "set-shared-server":
      object(next, "ssh").sharedServer = { enabled: change.enabled, groups: [...change.groups] };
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
export const KEY_PIN_TYPE = "hsulab.portal-key-pin/1";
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

/** `hsulab.portal-key-pin/1`: the Portal stream keys a machine trusts from now on (1–16). */
export function portalKeyPinDocument(kids: string[], now = new Date()): JsonObject {
  const unique = [...new Set(kids)];
  if (
    unique.length < 1 ||
    unique.length > 16 ||
    unique.some((kid) => !/^sha256:[0-9a-f]{64}$/.test(kid))
  )
    throw new SigningError("portal_key_pin_invalid", "入口金鑰清單格式不符，已停止。");
  return { type: KEY_PIN_TYPE, kids: unique, issuedAt: policyTime(now) };
}

/** Where the next link of a chain goes: its length and the hash of its last link. */
export type ChainHead = { userId: string; chainSeq: number; prevHash: string };

/**
 * The head of a chain from the link envelopes Connect returns with each key (root to key).
 * Every link is checked to continue the one before it, so a gap or a fork stops here.
 */
export async function chainHead(userId: string, links: { payload: string }[]): Promise<ChainHead> {
  const bySeq = new Map<number, { payload: string; link: JsonObject }>();
  for (const envelope of links) {
    const link = await openSignable(
      { payload: envelope.payload, challenge: await challengeOf(fromBase64Url(envelope.payload)) },
      LINK_TYPE,
    );
    if (link.userId !== userId || typeof link.chainSeq !== "number") throw tampered("鏈不符");
    const known = bySeq.get(link.chainSeq);
    if (known && known.payload !== envelope.payload) throw tampered("鏈分岔");
    bySeq.set(link.chainSeq, { payload: envelope.payload, link });
  }
  let prevHash = "";
  for (let seq = 0; seq < bySeq.size; seq++) {
    const entry = bySeq.get(seq);
    if (!entry || entry.link.prevHash !== prevHash) throw tampered("鏈不連續");
    prevHash = await challengeOf(fromBase64Url(entry.payload));
  }
  return { userId, chainSeq: bySeq.size, prevHash };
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
