import { ApiError, signPasskeyChainLink } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { UserFacingError } from "@/lib/errors";
import { queryClient } from "@/lib/query-client";
import { retryWhile } from "@/lib/retry";
import { addDeviceKey, getPasskeyLinkDraft } from "../api/client";
import { isConnectError } from "../api/request";
import { registerSessionKey } from "../session/binding";
import { linkablePasskey, passkeyCanSign } from "./linkable-passkey";

/*
 * A member's own Passkey joins the member's chain with Portal's signature, without a Passkey prompt
 * and without another device (hsulab-connect PROTOCOL.md 12.36). It works for an ended chain too.
 */

/**
 * - `joined`: the Passkey signs from now on.
 * - `own_signature`: Portal has no member key yet, or there is no chain. A Passkey or a device signs instead.
 * - `restart`: Portal no longer knows the Passkey the chain starts with, so no machine accepts what joins it.
 *   The Passkey starts a new chain instead (`RestartSigningStep`).
 */
export type JoinResult = "joined" | "own_signature" | "restart";

/** The other way on that a refusal asks for; undefined for a real failure. */
function otherWay(failure: unknown): JoinResult | undefined {
  if (failure instanceof ApiError)
    return failure.code === "member_key_not_configured" ? "own_signature" : undefined;
  if (!isConnectError(failure)) return undefined;
  if (failure.code === "no_signer_chain") return "own_signature";
  return failure.code === "chain_root_unbound" ? "restart" : undefined;
}

/** Connect learns of a new Passkey from Portal's directory, a moment after it was added. */
const notInDirectoryYet = (failure: unknown) =>
  isConnectError(failure) && failure.code === "passkey_not_registered";
/** It still did not know the Passkey, which is in the account: only time helps. */
const NOT_READY_YET = "這把 Passkey 還在準備，請一分鐘後再按「開啟簽署」。";
const onceRegistered = <T>(ask: () => Promise<T>) =>
  retryWhile(notInDirectoryYet, ask, { everyMs: 500, forMs: 4_000 });

/** Adds the Passkey to the chain. Portal may refuse until the person verifies again (`useReauth`). */
export async function joinChain(passkey: Passkey): Promise<JoinResult> {
  const linkable = linkablePasskey(passkey);
  try {
    const { payload } = await onceRegistered(() => getPasskeyLinkDraft(linkable));
    const signature = await signPasskeyChainLink(passkey.id, payload);
    await onceRegistered(() => addDeviceKey(linkable, { payload, signatures: [signature] }));
  } catch (failure) {
    const other = otherWay(failure);
    if (other) return other;
    if (notInDirectoryYet(failure)) throw new UserFacingError(NOT_READY_YET);
    throw failure;
  }
  // When this browser signed in with this Passkey, it may sign from now on.
  await registerSessionKey().catch(() => undefined);
  return "joined";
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
    .then(async (result) => {
      const signs = result === "joined";
      if (signs) await queryClient.invalidateQueries({ queryKey: ["connect"] });
      return signs;
    })
    .catch(() => false);
  const late = new Promise<boolean>((resolve) => setTimeout(resolve, waitMs, false));
  return Promise.race([joined, late]);
}
