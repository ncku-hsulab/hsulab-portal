import { request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { fromBase64Url } from "@/features/connect/signing/bytes";
import { TargetUnverified } from "./reasons";

/**
 * The genesis the web terminal checks the machine against (PROTOCOL.md 12.8). Connect returns the
 * machine's enrollment approval bundle as `genesisBundle` on the machine detail: a signed envelope
 * (`hsulab.enrollment-approval/1`) whose payload carries the genesis. The owner and kind are read
 * from that signed payload, never from Connect's own fields, and only they choose the anchors.
 */

const APPROVAL_TYPE = "hsulab.enrollment-approval/1";

export type GenesisOwner = { ownerUserId: string; kind: "PERSONAL" | "LAB" };

/** The owner and kind named by the genesis inside `bundle`. Throws TargetUnverified when unusable. */
export function genesisOwner(bundle: unknown): GenesisOwner {
  const payload = (bundle as { payload?: unknown } | null | undefined)?.payload;
  if (typeof payload !== "string") throw new TargetUnverified("genesis_missing");
  let document: unknown;
  try {
    document = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
  } catch {
    throw new TargetUnverified("genesis_malformed");
  }
  const head = document as { type?: unknown; genesis?: { ownerUserId?: unknown; kind?: unknown } };
  const owner = head.genesis?.ownerUserId;
  const kind = head.genesis?.kind;
  if (head.type !== APPROVAL_TYPE || typeof owner !== "string")
    throw new TargetUnverified("genesis_malformed");
  if (kind !== "PERSONAL" && kind !== "LAB") throw new TargetUnverified("genesis_malformed");
  return { ownerUserId: owner, kind };
}

/**
 * Portal's trust anchors for the owner: their signing passkey key IDs, plus every current
 * administrator's for a LAB machine (`admins=1`).
 */
export async function trustAnchorsOf(owner: GenesisOwner): Promise<string[]> {
  const query = new URLSearchParams({
    userId: owner.ownerUserId,
    admins: owner.kind === "LAB" ? "1" : "0",
  });
  const data = parseAs(schemas.ConnectTrustAnchors)(
    await request(`/connect/trust-anchors?${query}`, { invalidate: false }),
  );
  return data.keyIds;
}

export type MemberKeys = components["schemas"]["ConnectJwkSet"]["memberKeys"];

/** Portal's member keys, which verify the Passkeys that Portal added to a signer chain (PROTOCOL.md 12.36). */
export async function portalMemberKeys(): Promise<MemberKeys> {
  const data = parseAs(schemas.ConnectJwkSet)(
    await request("/connect-bridge/stream-keys", { invalidate: false }),
  );
  return data.memberKeys;
}
