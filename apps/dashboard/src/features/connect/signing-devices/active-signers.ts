import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { getDeviceChain } from "../api/client";
import type { DeviceChain } from "../api/types";
import { useConnect } from "../lib/query";

/*
 * Which keys of a member's chain sign now: the one place that says so. A Passkey that Portal no longer has signs
 * nothing new, but what it signed stands until it is stopped (hsulab-connect PROTOCOL.md 12.35, rule 5).
 */

type Chain = Pick<DeviceChain, "keys">;
/** The person's Passkeys in Portal. Null while they are not known: none then counts as removed. */
type Registered = readonly Pick<Passkey, "credentialId">[] | null;

const unrevoked = (chain: Chain) =>
  chain.keys.filter((key) => !key.revokedAt && key.kind !== "MACHINE");

/** Passkeys in the chain that Portal no longer has, and that are not stopped yet. */
export const leftoverPasskeys = (chain: Chain, registered: Registered) =>
  unrevoked(chain).filter(
    (key) =>
      key.kind === "PASSKEY" &&
      registered !== null &&
      !registered.some((passkey) => passkey.credentialId === key.credentialId),
  );

/** The keys that sign now. */
export function activeSigners(chain: Chain, registered: Registered) {
  const leftover = leftoverPasskeys(chain, registered);
  return unrevoked(chain).filter((key) => !leftover.includes(key));
}

/** The Passkeys that sign now. */
export const activePasskeys = (chain: Chain, registered: Registered) =>
  activeSigners(chain, registered).filter((key) => key.kind === "PASSKEY");

/** The person's keys that sign now, their Passkeys, and the removed ones not stopped yet, read together. */
async function readSigners(signal: AbortSignal) {
  const [chain, passkeys] = await Promise.all([getDeviceChain(signal), getPasskeys(signal)]);
  return {
    keys: activeSigners(chain, passkeys),
    passkeys,
    leftover: leftoverPasskeys(chain, passkeys),
  };
}

/** `readSigners` for a screen. Whatever re-reads the chain re-reads this too. */
export const useSigners = (options?: { enabled?: boolean; refreshMs?: number }) =>
  useConnect(["device-keys", "signers"], readSigners, options);
