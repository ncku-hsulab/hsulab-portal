import type { Envelope } from "../signing/ceremony";
import { revocationTemplates } from "../signing/revocation-documents";
import type { Signable } from "../signing/document";
import {
  list,
  obj,
  parseActivity,
  parseConfirmation,
  parseDeletionPreview,
  parseDeviceKey,
  parseDeviceLinkRequest,
  parseEnrollmentApproval,
  parseEnrollmentPreview,
  parseKeyGrant,
  parseLocalAccount,
  parseMachine,
  parseMachineDetail,
  parsePerson,
  parsePolicyVersion,
  parseReduction,
  parseRemovalStatus,
  parseRequest,
  parseSample,
  str,
} from "./parse";
import { connectRequest } from "./request";
import { eventStream, type EventStream } from "@/lib/realtime/event-stream";
import type {
  AccessRequest,
  CommandKind,
  DeleteOptions,
  DeviceChain,
  Machine,
  MachineKind,
  Permission,
  ReductionKind,
  RoleHit,
  SignedConnection,
} from "./types";

/**
 * Connect endpoints the dashboard uses, at the paths of `hsulab-connect/api/openapi.yaml`.
 * GAP marks a field the dashboard reads that the contract does not have yet (see types.ts).
 */

const id = encodeURIComponent;

export async function listMachines(scope: "mine" | "all", signal?: AbortSignal) {
  const data = obj(await connectRequest(`/machines?scope=${scope}`, { signal }));
  return {
    items: list(data.items, parseMachine),
    /** GAP: the list has no relay flag (it is on MachineDetail); absent reads as healthy. */
    relayHealthy: data.relayHealthy !== false,
  };
}

/** By current name or a name used in the last 30 days (D9). */
export async function getMachineByName(name: string, signal?: AbortSignal): Promise<Machine> {
  return parseMachine(await connectRequest(`/machines/by-name?name=${id(name)}`, { signal }));
}

export async function getMachine(machineId: string, signal?: AbortSignal) {
  return parseMachineDetail(await connectRequest(`/machines/${id(machineId)}`, { signal }));
}

export async function getMetrics(machineId: string, range: "1h" | "24h", signal?: AbortSignal) {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/metrics?range=${range}`, { signal }),
  );
  return list(data.samples, parseSample);
}

export type DraftResponse = Signable & {
  machineId: string;
  version: number;
  prevHash: string;
  /** The caller's chain proof the envelope travels with; kept exactly as sent. */
  chains?: unknown[];
  /** The signed version names an identity that is no longer the machine's. */
  enrollmentChanged: boolean;
  /** The key that signed the newest version is revoked. */
  signerRevoked: boolean;
  /** The machine's Mesh address, for display. The machine signs it, not the owner. */
  address: string | null;
};

export async function getPolicyDraft(
  machineId: string,
  format?: "mesh",
  signal?: AbortSignal,
): Promise<DraftResponse> {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/policy/draft${format ? "?format=mesh" : ""}`, {
      signal,
    }),
  );
  return {
    machineId: str(data.machineId),
    version: Number(data.version),
    prevHash: str(data.prevHash),
    payload: str(data.payload),
    challenge: str(data.challenge),
    chains: Array.isArray(data.chains) ? data.chains : undefined,
    enrollmentChanged: data.enrollmentChanged === true,
    // Absent on a Connect before PROTOCOL.md 12.34.
    signerRevoked: data.signerRevoked === true,
    address: typeof data.address === "string" ? data.address : null,
  };
}

/**
 * Where a signed version stands: the daemon acknowledged it (`appliedPolicyVersion`, from
 * PolicyResult), the machine is offline so it waits, or it was delivered and the daemon has not
 * reported applying it yet. Nothing is approved on the machine: the daemon applies it by itself.
 */
export type Applied = {
  version: number;
  applied: "machine" | "queued" | "sent";
  /** The machine to keep reading while it is "sent" (`followApplied`). */
  machineId?: string;
};

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

/** One read of where `version` stands on the machine, or null when it cannot be read. */
async function readApplied(machineId: string, version: number, signal?: AbortSignal) {
  const machine = await getMachine(machineId, signal).catch(() => null);
  if (!machine) return null;
  if ((machine.appliedPolicyVersion ?? 0) >= version)
    return { version, applied: "machine", machineId } as Applied;
  if (!machine.online) return { version, applied: "queued", machineId } as Applied;
  return { version, applied: "sent", machineId } as Applied;
}

/**
 * Where a just-uploaded version stands, from one read: a daemon that already reported goes
 * straight to 已生效; otherwise it is "sent" and the result screen follows it (`followApplied`).
 */
export async function appliedState(machineId: string, version: number): Promise<Applied> {
  return (await readApplied(machineId, version)) ?? { version, applied: "sent", machineId };
}

export type FollowAppliedOptions = {
  signal?: AbortSignal;
  /** Give up after this long, resolving with the "sent" state. */
  limitMs?: number;
  /** The realtime stream (`connect` events, P8). */
  stream?: Pick<EventStream, "subscribe" | "onStatus" | "connected">;
  read?: (machineId: string, version: number, signal?: AbortSignal) => Promise<Applied | null>;
  /** While the stream is down, the machine is read this often instead. */
  offlineReadMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

/**
 * Follows a "sent" version until the daemon reports it (or the machine goes offline), for up to
 * `limitMs`. It waits on the machine's `connect` realtime event and reads the machine then (the
 * relay posts the daemon's result at once, Connect PROTOCOL.md 12.27), once right after
 * subscribing, and after a reconnect. Only while the stream is down does it read on a timer.
 * Resolves with the last state; an abort ends it quietly.
 */
export function followApplied(
  applied: Applied,
  {
    signal,
    limitMs = 120_000,
    stream = eventStream,
    read = readApplied,
    offlineReadMs = 5_000,
    setTimer = (run, ms) => setTimeout(run, ms),
    clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  }: FollowAppliedOptions = {},
): Promise<Applied> {
  const machineId = applied.machineId;
  if (applied.applied !== "sent" || !machineId) return Promise.resolve(applied);
  return new Promise((resolve) => {
    let done = false;
    let reading = false;
    let again = false;
    let poll: unknown = null;
    const finish = (state: Applied) => {
      if (done) return;
      done = true;
      for (const off of offs) off();
      clearTimer(limit);
      if (poll !== null) clearTimer(poll);
      signal?.removeEventListener("abort", aborted);
      resolve(state);
    };
    const check = async () => {
      if (done) return;
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      const state = await read(machineId, applied.version, signal).catch(() => null);
      reading = false;
      if (state && state.applied !== "sent") return finish(state);
      if (again) {
        again = false;
        void check();
      }
    };
    const schedule = () => {
      if (done || poll !== null || stream.connected) return;
      poll = setTimer(() => {
        poll = null;
        void check();
        schedule();
      }, offlineReadMs);
    };
    const aborted = () => finish(applied);
    const offs = [
      stream.subscribe("connect", (data) => {
        if (data.machineId === machineId) void check();
      }),
      stream.onStatus((connected, reconnected) => {
        if (connected && reconnected) void check();
        if (!connected) schedule();
      }),
    ];
    const limit = setTimer(() => finish(applied), limitMs);
    if (signal?.aborted) return finish(applied);
    signal?.addEventListener("abort", aborted, { once: true });
    // A result that arrived before the subscription is read here.
    void check();
    schedule();
  });
}

export async function uploadPolicy(machineId: string, envelope: Envelope): Promise<Applied> {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/policy`, { method: "POST", body: envelope }),
  );
  return appliedState(machineId, Number(data.version));
}

/** A reduction takes effect in Connect at once; no signature (U1–U4 follow-ups). */
export async function reduceAccess(machineId: string, kind: ReductionKind, target = "") {
  return parseReduction(
    await connectRequest(`/machines/${id(machineId)}/reductions`, {
      method: "POST",
      body: target ? { kind, target } : { kind },
    }),
  );
}

export async function revokeGrant(machineId: string, grantId: string) {
  await connectRequest(`/machines/${id(machineId)}/grants/${id(grantId)}/revoke`, {
    method: "POST",
  });
}

export async function sendCommand(machineId: string, kind: CommandKind, version?: string) {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/commands`, {
      method: "POST",
      body: version ? { kind, version } : { kind },
    }),
  );
  return { id: str(data.id), queued: data.queued === true };
}

/** Only while the command is queued for an offline machine (409 `command_in_flight` after). */
export async function cancelCommand(machineId: string, commandId: string) {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/commands/${id(commandId)}/cancel`, {
      method: "POST",
    }),
  );
  return { canceled: data.canceled === true };
}

export async function setAutoUpdate(machineId: string, autoUpdate: boolean) {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/settings`, {
      method: "PATCH",
      body: { autoUpdate },
    }),
  );
  return { autoUpdate: data.autoUpdate === true };
}

export async function renameMachine(machineId: string, name: string) {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/rename`, { method: "POST", body: { name } }),
  );
  return { name: str(data.name), previousName: str(data.previousName) };
}

export async function getDeletionPreview(machineId: string, signal?: AbortSignal) {
  return parseDeletionPreview(
    await connectRequest(`/machines/${id(machineId)}/deletion`, { signal }),
  );
}

/**
 * Removes the machine. With local accounts (T-B6): after the removal succeeded, pass its
 * `accountRemovalId`; an offline machine either queues it (`accounts: "queue"`, a tombstone keeps
 * the daemon admitted until it reports) or keeps the accounts (`accounts: "keep"`).
 */
export async function deleteMachine(
  machineId: string,
  confirmName: string,
  options: DeleteOptions = {},
) {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/delete`, {
      method: "POST",
      body: { confirmName, ...options },
    }),
  );
  return { accountsQueued: data.accountsQueued === true };
}

export async function listRequests(role: "incoming" | "outgoing", signal?: AbortSignal) {
  const data = obj(await connectRequest(`/requests?role=${role}`, { signal }));
  return list(data.items, parseRequest);
}

/**
 * One request. The contract has no `GET /requests/{id}`, so it is found in the caller's two
 * lists (the server already filters them by visibility).
 */
export async function getRequest(requestId: string, signal?: AbortSignal) {
  const [incoming, outgoing] = await Promise.all([
    listRequests("incoming", signal),
    listRequests("outgoing", signal),
  ]);
  const incomingMatch = incoming.find((request) => request.id === requestId);
  if (incomingMatch) return { request: incomingMatch, incoming: true };
  const outgoingMatch = outgoing.find((request) => request.id === requestId);
  return outgoingMatch ? { request: outgoingMatch, incoming: false } : null;
}

export type NewRequest = {
  machineId: string;
  permissions: Permission[];
  sshAccounts: string[];
  durationSec: number | null;
  reason: string;
  deviceKeyId: string;
};

export async function createRequest(body: NewRequest): Promise<AccessRequest> {
  return parseRequest(await connectRequest("/requests", { method: "POST", body }));
}

export async function approveRequest(requestId: string, policy: Envelope) {
  return parseRequest(
    await connectRequest(`/requests/${id(requestId)}/approve`, {
      method: "POST",
      body: { policy },
    }),
  );
}

/**
 * 拒絕 acts at once; for `undoUntil` (about 10 s) it can be taken back with `undoDenyRequest`.
 * The requester is told only after that window, and not at all when it is undone.
 */
export async function denyRequest(
  requestId: string,
): Promise<{ request: AccessRequest; undoUntil: string | null }> {
  const data = await connectRequest(`/requests/${id(requestId)}/deny`, { method: "POST" });
  const undoUntil = obj(data).undoUntil;
  return {
    request: parseRequest(data),
    undoUntil: typeof undoUntil === "string" ? undoUntil : null,
  };
}

/**
 * Back to PENDING with the same expiry (Connect c68f726). 409 `undo_expired` after the window,
 * 409 `request_not_denied` when it is not denied (or already undone), 403 `not_the_decider`
 * for anyone but the person who denied it.
 */
export async function undoDenyRequest(requestId: string) {
  return parseRequest(
    await connectRequest(`/requests/${id(requestId)}/undo-deny`, { method: "POST" }),
  );
}

export async function cancelRequest(requestId: string) {
  return parseRequest(
    await connectRequest(`/requests/${id(requestId)}/cancel`, { method: "POST" }),
  );
}

export async function getDeviceChain(signal?: AbortSignal): Promise<DeviceChain> {
  const data = obj(await connectRequest("/device-keys", { signal }));
  return {
    userId: str(data.userId),
    chainRootKeyId: str(data.chainRootKeyId),
    links: list(data.links, (item) => {
      const link = obj(item);
      return { payload: str(link.payload), signatures: list(link.signatures, obj) };
    }),
    keys: list(data.items, parseDeviceKey),
    // An older Connect has no session keys: an empty list.
    sessionKeys: Array.isArray(data.sessionKeys)
      ? list(data.sessionKeys, (item) => {
          const row = obj(item);
          return {
            id: str(row.id),
            keyId: str(row.keyId),
            label: str(row.label),
            issuedAt: str(row.issuedAt),
            expiresAt: str(row.expiresAt),
            lastUsedAt: typeof row.lastUsedAt === "string" ? row.lastUsedAt : null,
            current: row.current === true,
          };
        })
      : [],
    retiredKeyIds: Array.isArray(data.retiredKeyIds)
      ? data.retiredKeyIds.filter((item): item is string => typeof item === "string")
      : [],
  };
}

/** Ends one browser's signing (POST /session-keys/{id}/revoke). */
export async function revokeSessionKey(sessionKeyId: string) {
  await connectRequest(`/session-keys/${id(sessionKeyId)}/revoke`, { method: "POST", body: {} });
}

export async function listDeviceKeys(signal?: AbortSignal) {
  return (await getDeviceChain(signal)).keys;
}

export type RevokeOptions = {
  lost: boolean;
  alsoRemoveApproved: boolean;
  alsoRevokeGrants: boolean;
};

/**
 * Revokes a key and what it approved. Connect refuses a revocation without one signed
 * `hsulab.key-revocation/1` document per revoked key (protocol v0.9.1): `documents` are those envelopes.
 */
export async function revokeDeviceKey(
  keyId: string,
  options: RevokeOptions,
  documents: Envelope[],
) {
  const data = obj(
    await connectRequest(`/device-keys/${id(keyId)}/revoke`, {
      method: "POST",
      body: { ...options, documents },
    }),
  );
  return {
    revokedDeviceKeyIds: list(data.revokedDeviceKeyIds, str),
    revokedGrants: Number(data.revokedGrants),
  };
}

/**
 * The revocation templates for a key (revoke-preview): one per key the revocation removes, and the
 * chain proof the documents are checked with. `connections`: the machines that stop until their rules
 * are signed again. Options that remove approved devices change both lists.
 */
export async function getRevocationTemplates(
  keyId: string,
  alsoRemoveApproved: boolean,
  signal?: AbortSignal,
) {
  const query = alsoRemoveApproved ? "?alsoRemoveApproved=true" : "";
  const data = obj(
    await connectRequest(`/device-keys/${id(keyId)}/revoke-preview${query}`, { signal }),
  );
  return {
    templates: revocationTemplates(data.documents),
    chains: Array.isArray(data.chains) ? (data.chains as unknown[]) : [],
    // Absent on a Connect before PROTOCOL.md 12.34.
    connections: list(data.connections ?? [], (item): SignedConnection => {
      const machine = obj(item);
      return { machineId: str(machine.machineId), name: str(machine.name) };
    }),
  };
}

/** Devices this key approved (transitively) and the grants they introduced. */
export async function getRevokePreview(keyId: string, signal?: AbortSignal) {
  const data = obj(await connectRequest(`/device-keys/${id(keyId)}/revoke-preview`, { signal }));
  return {
    keyId: str(data.keyId),
    approvedDevices: list(data.approvedDevices, parseDeviceKey),
    grantCount: list(data.grants, obj).length,
  };
}

/** Still-active grants bound to the key or introduced by it, with names. */
export async function getKeyGrants(keyId: string, signal?: AbortSignal) {
  return list(
    obj(await connectRequest(`/device-keys/${id(keyId)}/grants`, { signal })).items,
    parseKeyGrant,
  );
}

export type PasskeyToLink = { label: string; publicKey: string; credentialId: string };

/** The unsigned device link that adds a passkey (COSE public key) to the caller's chain. */
export async function getPasskeyLinkDraft(passkey: PasskeyToLink) {
  const data = obj(
    await connectRequest("/device-keys/link-draft", {
      method: "POST",
      body: { kind: "PASSKEY", ...passkey },
    }),
  );
  return {
    payload: str(data.payload),
    challenge: str(data.challenge),
    chainSeq: Number(data.chainSeq),
    prevHash: str(data.prevHash),
  };
}

/** `{chainRoot}`: a passkey roots an empty chain with a signed `hsulab.chain-root/1`. */
export async function createChainRoot(chainRoot: Envelope) {
  return parseDeviceKey(
    await connectRequest("/device-keys", { method: "POST", body: { chainRoot } }),
  );
}

/** A CLI key waiting to be linked (PK-1); only its owner sees it, anyone else gets 404. */
export async function getDeviceLinkRequest(code: string, signal?: AbortSignal) {
  return parseDeviceLinkRequest(
    await connectRequest(`/device-link-requests/${id(code)}`, { signal }),
  );
}

/**
 * Links the pending key: the draft payload signed once. On an empty chain `passkeyRoot` is the
 * Portal passkey that signed, which becomes the implicit root.
 */
export async function linkPendingDevice(
  code: string,
  link: Envelope,
  passkeyRoot?: { credentialId: string; publicKey: string },
) {
  return parseDeviceKey(
    await connectRequest(`/device-keys/pending/${id(code)}/link`, {
      method: "POST",
      body: passkeyRoot ? { link, passkeyRoot } : { link },
    }),
  );
}

export async function addDeviceKey(passkey: PasskeyToLink, link: Envelope) {
  return parseDeviceKey(
    await connectRequest("/device-keys", {
      method: "POST",
      body: { kind: "PASSKEY", ...passkey, link },
    }),
  );
}

/**
 * Starts a new chain generation. `chainRoot`: a Passkey-signed `hsulab.chain-root/1`, whose fresh
 * `issuedAt` is itself the recent check (one Passkey prompt, no separate 確認是你本人).
 * `root`: a self-signed CLI root, which needs `auth_time` within 5 minutes.
 */
export async function resetChain(body: { chainRoot: Envelope } | { root: Envelope }) {
  return parseDeviceKey(await connectRequest("/device-keys/reset", { method: "POST", body }));
}

/**
 * A pending request for one of this account's Passkeys, for a chain with no Passkey yet: another
 * signing device (`hsulab device approve <code>`) signs its link.
 */
export async function createPendingPasskeyLink(passkey: PasskeyToLink) {
  const data = obj(
    await connectRequest("/device-keys/pending", {
      method: "POST",
      body: { kind: "PASSKEY", ...passkey },
    }),
  );
  return { code: str(data.code), words: list(data.words, str), expiresAt: str(data.expiresAt) };
}

/** The caller's open device-link requests, newest first. */
export async function listPendingLinks(signal?: AbortSignal) {
  const data = obj(await connectRequest("/device-link-requests", { signal }));
  return list(data.items, (item) => {
    const row = obj(item);
    return {
      code: str(row.code),
      kind: row.kind === "PASSKEY" ? ("PASSKEY" as const) : ("CLI" as const),
      label: str(row.label),
      keyId: str(row.keyId),
      words: list(row.words, str),
      expiresAt: str(row.expiresAt),
    };
  });
}

/** Stores a MACHINE device link under the owner's live chain (owner only). */
export async function addMachineLink(machineId: string, link: Envelope) {
  const data = obj(
    await connectRequest(`/machines/${id(machineId)}/machine-links`, {
      method: "POST",
      body: link,
    }),
  );
  return { machineId: str(data.machineId), keyId: str(data.keyId) };
}

/** Members and directory roles for the share sheet and signer pickers (`include=roles`). */
export async function searchPeople(query: string, signal?: AbortSignal) {
  const data = obj(await connectRequest(`/people?q=${id(query)}&include=roles`, { signal }));
  return {
    people: list(data.items, parsePerson),
    roles: Array.isArray(data.roles)
      ? list(data.roles, (role): RoleHit => {
          const item = obj(role);
          return { id: str(item.id), name: str(item.name) };
        })
      : [],
  };
}

/** Method A: the pending enrollment by the code the machine shows, for the chosen kind. */
export async function previewEnrollment(
  userCode: string,
  kind?: MachineKind,
  signal?: AbortSignal,
) {
  return parseEnrollmentPreview(
    await connectRequest(`/enrollments/by-code/${id(userCode)}${kind ? `?kind=${kind}` : ""}`, {
      signal,
    }),
  );
}

export async function approveEnrollment(
  enrollmentId: string,
  body: { userCode: string; kind: MachineKind; approval: Envelope },
) {
  return parseEnrollmentApproval(
    await connectRequest(`/enrollments/${id(enrollmentId)}/approve`, { method: "POST", body }),
  );
}

/** Audited sessions, newest first, 50 per page. */
export async function listActivity(
  machineId: string,
  before: string | null | undefined,
  signal?: AbortSignal,
  kind?: "SSH" | "FORWARD" | "ROUTE",
) {
  const params = new URLSearchParams();
  if (before) params.set("before", id(before));
  if (kind) params.set("kind", kind);
  const query = params.size ? `?${params}` : "";
  const data = obj(await connectRequest(`/machines/${id(machineId)}/activity${query}`, { signal }));
  return {
    items: list(data.items, parseActivity),
    next: typeof data.next === "string" ? data.next : null,
  };
}

/** Accounts hsulabd created (shared-server ledger). */
export async function listLocalAccounts(machineId: string, signal?: AbortSignal) {
  return list(
    obj(await connectRequest(`/machines/${id(machineId)}/accounts`, { signal })).items,
    parseLocalAccount,
  );
}

/** Queues a signed `hsulab.account-removal/1` for up to 24 h until the daemon reports. */
export async function submitAccountRemoval(machineId: string, document: Envelope) {
  return parseRemovalStatus(
    await connectRequest(`/machines/${id(machineId)}/account-removals`, {
      method: "POST",
      body: document,
    }),
  );
}

export async function getAccountRemoval(machineId: string, removalId: string) {
  return parseRemovalStatus(
    await connectRequest(`/machines/${id(machineId)}/account-removals/${id(removalId)}`),
  );
}

/** Polls a removal while it is queued and the machine is online, for up to about 20 s. */
export async function awaitAccountRemoval(
  machineId: string,
  removalId: string,
  { tries = 10, intervalMs = 2000 } = {},
) {
  let status = await getAccountRemoval(machineId, removalId);
  for (let attempt = 1; attempt < tries && status.status === "queued"; attempt++) {
    await wait(intervalMs);
    status = await getAccountRemoval(machineId, removalId);
  }
  return status;
}

export async function getAccountConfirmation(
  machineId: string,
  confirmationId: string,
  signal?: AbortSignal,
) {
  return parseConfirmation(
    await connectRequest(`/machines/${id(machineId)}/account-confirmations/${id(confirmationId)}`, {
      signal,
    }),
  );
}

/** The same person approves the creation the CLI asked for without a TTY (I4). */
export async function approveAccountConfirmation(machineId: string, confirmationId: string) {
  const data = obj(
    await connectRequest(
      `/machines/${id(machineId)}/account-confirmations/${id(confirmationId)}/approve`,
      { method: "POST" },
    ),
  );
  return { status: str(data.status), online: data.online === true, expiresAt: str(data.expiresAt) };
}

/** Signed policy versions (簽署紀錄), newest first. */
export async function listPolicyVersions(machineId: string, signal?: AbortSignal) {
  return list(
    obj(await connectRequest(`/machines/${id(machineId)}/policy/history`, { signal })).items,
    parsePolicyVersion,
  );
}

/** D10: mount a service in this person's hosts block on all their devices. */
export async function setServiceMount(machineId: string, service: string, enabled: boolean) {
  await connectRequest(`/me/mounts/${id(machineId)}/${id(service)}`, {
    method: "PUT",
    body: { enabled },
  });
}
