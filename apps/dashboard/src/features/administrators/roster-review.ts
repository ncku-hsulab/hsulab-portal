import type { ReviewRow } from "@/features/connect/signing/describe";
import { isObject, type Json, type JsonObject } from "@/features/connect/signing/jcs";

/**
 * The review of an administrator roster change, and the checks before a Passkey signs it. Pure, so
 * it is tested without the page: the names and the chain roots come from Portal's own view of the
 * people, the drafted document from Connect.
 */

/** One entry of a roster version's `revokedSigners` (protocol v0.9.0): a key that may no longer sign. */
export type RevokedSigner = {
  userId: string;
  keyId: string;
  revokedAtChainSeq: number;
  revokedAtHeadHash: string;
};

export type RosterPersonView = {
  userId: string;
  name: string;
  /** The key IDs of this person's Passkeys that can sign (the chain roots a version may name). */
  passkeyKeyIds: readonly string[];
};

export type RosterDiffInput = {
  /** Whether a roster has been signed (the first list is a creation, not a diff). */
  genesis: boolean;
  /** The administrators Portal has now (user IDs). */
  current: readonly string[];
  /** The administrators the change leaves (user IDs). */
  next: readonly string[];
};

export function nameOf(people: readonly RosterPersonView[], userId: string): string {
  return people.find((person) => person.userId === userId)?.name ?? "未知成員";
}

/** The sentence and rows that say what the new version changes, against the roster Portal has. */
export function diffReview(
  people: readonly RosterPersonView[],
  input: RosterDiffInput,
): { sentence: string; rows: ReviewRow[] } {
  if (!input.genesis)
    return {
      sentence: `建立管理員名單，共 ${input.next.length} 位管理員`,
      rows: [{ label: "管理員", value: input.next.map((id) => nameOf(people, id)).join("、") }],
    };
  const current = new Set(input.current);
  const after = new Set(input.next);
  const added = input.next.filter((id) => !current.has(id)).map((id) => nameOf(people, id));
  const removed = input.current.filter((id) => !after.has(id)).map((id) => nameOf(people, id));
  const rows: ReviewRow[] = [];
  if (added.length) rows.push({ label: "新增", value: added.join("、") });
  if (removed.length) rows.push({ label: "移除", value: removed.join("、") });
  const parts = [
    added.length ? `新增 ${added.join("、")} 為管理員` : "",
    removed.length ? `移除 ${removed.join("、")} 的管理員身分` : "",
  ].filter(Boolean);
  return { sentence: parts.join("；") || "管理員名單不變", rows };
}

/** The administrators a drafted document names, with the chain root each signature must use. */
export function draftedAdmins(document: JsonObject): { userId: string; chainRootKeyId: string }[] {
  const list = document.admins;
  if (!Array.isArray(list)) throw new Error("名單內容不正確，沒有任何變更。");
  return list.map((item) => {
    if (
      !isObject(item) ||
      typeof item.userId !== "string" ||
      typeof item.chainRootKeyId !== "string"
    )
      throw new Error("名單內容不正確，沒有任何變更。");
    return { userId: item.userId, chainRootKeyId: item.chainRootKeyId };
  });
}

/**
 * The first administrator whose drafted chain root is not one of their own Passkeys, or null. A
 * mismatch means the signature would not be theirs, so nothing is signed.
 */
export function chainRootMismatch(
  people: readonly RosterPersonView[],
  drafted: readonly { userId: string; chainRootKeyId: string }[],
): string | null {
  for (const admin of drafted) {
    const person = people.find((item) => item.userId === admin.userId);
    if (!person || !person.passkeyKeyIds.includes(admin.chainRootKeyId))
      return nameOf(people, admin.userId);
  }
  return null;
}

/**
 * The revoked signers the drafted document carries (cumulative, as the protocol requires). The field
 * is required, even when empty: a draft without it is refused rather than read as "no revocations".
 */
export function draftedRevokedSigners(document: JsonObject): RevokedSigner[] {
  const list = document.revokedSigners;
  if (!Array.isArray(list)) throw new Error("名單內容不正確，沒有任何變更。");
  return list.map((item: Json) => {
    if (
      !isObject(item) ||
      typeof item.userId !== "string" ||
      typeof item.keyId !== "string" ||
      typeof item.revokedAtChainSeq !== "number" ||
      typeof item.revokedAtHeadHash !== "string"
    )
      throw new Error("名單內容不正確，沒有任何變更。");
    return {
      userId: item.userId,
      keyId: item.keyId,
      revokedAtChainSeq: item.revokedAtChainSeq,
      revokedAtHeadHash: item.revokedAtHeadHash,
    };
  });
}

/** The short form of a key ID for a person to recognize: the first 8 hex characters after `sha256:`. */
export function shortKeyId(keyId: string): string {
  return keyId.replace(/^sha256:/, "").slice(0, 8);
}

/** Read-only rows for the revoked keys: who, which key (short id). Empty when nothing is revoked. */
export function revokedSignerRows(
  people: readonly RosterPersonView[],
  revoked: readonly RevokedSigner[],
): ReviewRow[] {
  return revoked.map((signer) => ({
    label: "已撤銷的金鑰",
    value: `${nameOf(people, signer.userId)} · 金鑰 ${shortKeyId(signer.keyId)}`,
  }));
}
