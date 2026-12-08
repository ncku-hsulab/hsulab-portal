import type { Envelope } from "../signing/ceremony";
import { appliedState, type Applied } from "./client";
import { list, obj, parseAuthorityChange } from "./parse";
import { connectRequest } from "./request";
import type { AuthorityChange, AuthorityTarget } from "./types";

/**
 * Change of authority (handover) endpoints, PROTOCOL.md 12.1b. Connect never signs: every
 * signature here is the browser's, made with the caller's own Passkey or session key.
 */

const id = encodeURIComponent;

const base = (machineId: string) => `/machines/${id(machineId)}/authority-changes`;

export type ProposeAuthority = {
  target: AuthorityTarget;
  /** keep: the old owner stays a grantee with what they hold; remove: they lose every grant. */
  previousOwner: "keep" | "remove";
};

/** Proposes a change. A lab target is ready to sign at once; a user target waits for acceptance. */
export async function proposeAuthority(machineId: string, body: ProposeAuthority) {
  return parseAuthorityChange(await connectRequest(base(machineId), { method: "POST", body }));
}

export async function getAuthorityChange(
  machineId: string,
  changeId: string,
  signal?: AbortSignal,
): Promise<AuthorityChange> {
  return parseAuthorityChange(
    await connectRequest(`${base(machineId)}/${id(changeId)}`, { signal }),
  );
}

export async function cancelAuthority(machineId: string, changeId: string) {
  return parseAuthorityChange(
    await connectRequest(`${base(machineId)}/${id(changeId)}/cancel`, { method: "POST" }),
  );
}

/** The target declines the offer; the proposer is told. */
export async function declineAuthority(machineId: string, changeId: string) {
  return parseAuthorityChange(
    await connectRequest(`${base(machineId)}/${id(changeId)}/decline`, { method: "POST" }),
  );
}

/** The target accepts with the acceptance envelope signed by its own chain. */
export async function acceptAuthority(machineId: string, changeId: string, acceptance: Envelope) {
  return parseAuthorityChange(
    await connectRequest(`${base(machineId)}/${id(changeId)}/accept`, {
      method: "POST",
      body: acceptance,
    }),
  );
}

/**
 * A current signer submits the signed final version. The version is applied to the machine, so
 * the result reads like any other policy upload (已生效 or 已送出).
 */
export async function submitAuthority(
  machineId: string,
  changeId: string,
  envelope: Envelope,
): Promise<Applied> {
  const data = obj(
    await connectRequest(`${base(machineId)}/${id(changeId)}/submit`, {
      method: "POST",
      body: envelope,
    }),
  );
  return appliedState(machineId, Number(data.version));
}

/** Offers waiting for the caller's acceptance (each with `machineName` and its offer). */
export async function listOfferedAuthority(signal?: AbortSignal): Promise<AuthorityChange[]> {
  const data = obj(await connectRequest("/me/authority-changes", { signal }));
  return list(data.items, parseAuthorityChange);
}

export const authorityStatusLabel: Record<AuthorityChange["status"], string> = {
  PENDING_ACCEPTANCE: "等待接受",
  PENDING_SIGNATURE: "等待簽署",
  APPLIED: "已完成",
  DECLINED: "已婉拒",
  CANCELED: "已取消",
};
