import { ApiError, signPasskeyChainLink } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { addDeviceKey, getPasskeyLinkDraft } from "../api/client";
import { isConnectError } from "../api/request";
import { useConnectAvailability } from "../lib/availability";
import { useConnectRefresh } from "../lib/query";
import { registerSessionKey } from "../session/binding";
import { linkablePasskey, passkeyCanSign } from "./linkable-passkey";

/*
 * A member's own Passkey joins the member's chain with Portal's signature, without a Passkey prompt
 * and without another device (hsulab-connect PROTOCOL.md 12.35). It works for an ended chain too.
 */

/** Portal has no member key yet, or there is no chain to join: a Passkey or a device signs instead. */
function needsOwnSignature(failure: unknown) {
  if (failure instanceof ApiError) return failure.code === "member_key_not_configured";
  return isConnectError(failure) && failure.code === "no_signer_chain";
}

/**
 * Adds the Passkey to the chain. False: Portal cannot do it here, so the flows where a Passkey or a
 * device signs take over. Portal may refuse until the person verifies again (`useReauth`).
 */
export async function joinChain(passkey: Passkey): Promise<boolean> {
  const linkable = linkablePasskey(passkey);
  try {
    const { payload } = await getPasskeyLinkDraft(linkable);
    const signature = await signPasskeyChainLink(passkey.id, payload);
    await addDeviceKey(linkable, { payload, signatures: [signature] });
  } catch (failure) {
    if (needsOwnSignature(failure)) return false;
    throw failure;
  }
  // When this browser signed in with this Passkey, it may sign from now on.
  await registerSessionKey().catch(() => undefined);
  return true;
}

/**
 * For a Passkey added a moment ago: whether it can sign now. Never fails, because the Passkey itself
 * is added: its page still offers 開啟簽署.
 */
export function useJoinNewPasskey() {
  const up = useConnectAvailability() === "up";
  const refresh = useConnectRefresh();
  return async (passkey: Passkey): Promise<boolean> => {
    if (!up || !passkeyCanSign(passkey)) return false;
    const joined = await joinChain(passkey).catch(() => false);
    if (joined) await refresh();
    return joined;
  };
}
