import type { Envelope } from "../signing/ceremony";
import type { Signable } from "../signing/document";
import { connectRequest } from "./request";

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
  await connectRequest("/admin-roster", { method: "POST", body: { envelope } });
}

/** An administrator's key that Connect has revoked and that the signed list does not carry yet. */
export type PendingAdminKeyRevocation = { userId: string; keyId: string };

/**
 * Connect's roster status: the administrator keys it has revoked, which the latest signed version
 * does not list yet (`pendingRevokedAdminKeys`). An absent field means none. A failure is the caller's
 * to show; the banner that depends on it stays hidden meanwhile.
 */
export async function getPendingAdminKeyRevocations(): Promise<PendingAdminKeyRevocation[]> {
  const status = await connectRequest("/admin-roster");
  const list =
    typeof status === "object" && status !== null
      ? (status as { pendingRevokedAdminKeys?: unknown }).pendingRevokedAdminKeys
      : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const { userId, keyId } = item as { userId?: unknown; keyId?: unknown };
    return typeof userId === "string" && typeof keyId === "string" ? [{ userId, keyId }] : [];
  });
}
