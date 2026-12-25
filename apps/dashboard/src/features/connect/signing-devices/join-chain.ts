import { ApiError, signPasskeyChainLink } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { queryClient } from "@/lib/query-client";
import { retryWhile } from "@/lib/retry";
import { addDeviceKey, getPasskeyLinkDraft } from "../api/client";
import { isConnectError } from "../api/request";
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

/** Connect learns of a new Passkey from Portal's directory, a moment after it was added. */
const notInDirectoryYet = (failure: unknown) =>
  isConnectError(failure) && failure.code === "passkey_not_registered";
const onceRegistered = <T>(ask: () => Promise<T>) =>
  retryWhile(notInDirectoryYet, ask, { everyMs: 500, forMs: 4_000 });

/**
 * Adds the Passkey to the chain. False: Portal cannot do it here, so the flows where a Passkey or a
 * device signs take over. Portal may refuse until the person verifies again (`useReauth`).
 */
export async function joinChain(passkey: Passkey): Promise<boolean> {
  const linkable = linkablePasskey(passkey);
  try {
    const { payload } = await onceRegistered(() => getPasskeyLinkDraft(linkable));
    const signature = await signPasskeyChainLink(passkey.id, payload);
    await onceRegistered(() => addDeviceKey(linkable, { payload, signatures: [signature] }));
  } catch (failure) {
    if (needsOwnSignature(failure)) return false;
    throw failure;
  }
  // When this browser signed in with this Passkey, it may sign from now on.
  await registerSessionKey().catch(() => undefined);
  return true;
}

/** How long a flow that shows the answer waits for it at most. */
const JOIN_WAIT_MS = 5_000;

/**
 * For a Passkey added a moment ago: whether it can sign now. Never fails and never takes long,
 * because the Passkey itself is added: its page still offers 開啟簽署.
 */
export function joinNewPasskey(passkey: Passkey, waitMs = JOIN_WAIT_MS): Promise<boolean> {
  if (!passkeyCanSign(passkey)) return Promise.resolve(false);
  const joined = joinChain(passkey)
    .then(async (signs) => {
      if (signs) await queryClient.invalidateQueries({ queryKey: ["connect"] });
      return signs;
    })
    .catch(() => false);
  const late = new Promise<boolean>((resolve) => setTimeout(resolve, waitMs, false));
  return Promise.race([joined, late]);
}
