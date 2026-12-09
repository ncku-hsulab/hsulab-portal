import type { Envelope } from "../signing/ceremony";
import type { Signable } from "../signing/document";
import { connectRequest, isConnectError } from "./request";

/**
 * The signed administrator roster (`hsulab.admin-roster/1`, 2026-12-09). Connect drafts the next
 * version for the administrators named, verifies a signed one and stores it; the browser makes the
 * signature with the signer's own Passkey, and Connect never signs.
 */

export const ADMIN_ROSTER_TYPE = "hsulab.admin-roster/1";

/**
 * The unsigned next version (the same shape as the policy drafts the signing sheet signs), with
 * the chain proofs Connect built for its signers, kept exactly as sent.
 */
export async function getAdminRosterDraft(
  admins: string[],
): Promise<Signable & { chains?: unknown[] }> {
  return (await connectRequest("/admin-roster/drafts", {
    method: "POST",
    body: { admins },
  })) as Signable & { chains?: unknown[] };
}

/** Submits the signed version. Portal learns it from Connect's push (P9), not from this page. */
export async function submitAdminRoster(envelope: Envelope): Promise<void> {
  try {
    await connectRequest("/admin-roster", { method: "POST", body: { envelope } });
  } catch (failure) {
    const message = isConnectError(failure) ? rosterRefusalMessage(failure.code) : undefined;
    if (message) throw new Error(message);
    throw failure;
  }
}

/** An administrator's key that Connect has revoked and that the signed list does not carry yet. */
export type PendingAdminKeyRevocation = { userId: string; keyId: string };

/**
 * A version Connect has drafted that needs more signatures (protocol v0.10.0 threshold): the
 * drafted document, the administrators who have signed it so far, and how many are needed.
 */
export type PendingAdminRoster = {
  document: Signable & { chains?: unknown[] };
  signers: string[];
  required: number;
};

/** A revocation of an administrator's key whose administrator-path documents are not all signed yet. */
export type UnsignedRevocation = { userId: string; keyId: string };

export type AdminRosterStatus = {
  pending: PendingAdminRoster | null;
  pendingRevokedKeys: PendingAdminKeyRevocation[];
  unsignedRevocations: UnsignedRevocation[];
};

/** Connect's refusal, as a line for the administrator (only the codes the roster page shows). */
export function rosterRefusalMessage(code: string | undefined): string | undefined {
  return code === "roster_threshold_unmet" ? "還需要另一位管理員確認。" : undefined;
}

const pairs = (list: unknown, key: string) =>
  Array.isArray(list)
    ? list.flatMap((item: unknown) => {
        if (typeof item !== "object" || item === null) return [];
        const value = item as Record<string, unknown>;
        return typeof value.userId === "string" && typeof value[key] === "string"
          ? [{ userId: value.userId, keyId: value[key] as string }]
          : [];
      })
    : [];

/**
 * Connect's roster status: the pending version awaiting co-signatures (`pending`), the revoked
 * administrator keys the signed list does not carry yet (`pendingRevokedSigners`), and the
 * revocations still needing an administrator's signature (`unsignedRevocations`). Absent fields
 * mean none. A failure is the caller's to show.
 */
export async function getAdminRosterStatus(): Promise<AdminRosterStatus> {
  const status = (await connectRequest("/admin-roster")) as Record<string, unknown> | null;
  const body = typeof status === "object" && status !== null ? status : {};
  const pendingRaw = body.pending as Record<string, unknown> | null | undefined;
  const pending =
    pendingRaw && typeof pendingRaw === "object" && pendingRaw.document
      ? {
          document: pendingRaw.document as Signable & { chains?: unknown[] },
          signers: Array.isArray(pendingRaw.signers)
            ? pendingRaw.signers.filter((id): id is string => typeof id === "string")
            : [],
          required: typeof pendingRaw.required === "number" ? pendingRaw.required : 1,
        }
      : null;
  return {
    pending,
    pendingRevokedKeys: pairs(body.pendingRevokedSigners, "keyId"),
    unsignedRevocations: pairs(body.unsignedRevocations, "keyId"),
  };
}

/** Only the revoked keys, for the banner that stays in place from the earlier round. */
export async function getPendingAdminKeyRevocations(): Promise<PendingAdminKeyRevocation[]> {
  return (await getAdminRosterStatus()).pendingRevokedKeys;
}
