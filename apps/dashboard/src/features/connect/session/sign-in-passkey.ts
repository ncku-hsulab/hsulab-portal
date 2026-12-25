import { useEffect, useState } from "react";
import { getPasskeys } from "@/api/client";
import type { DeviceChain } from "../api/types";
import { passkeyCanSign } from "../signing-devices/linkable-passkey";
import { readSession } from "./store";

/**
 * This sign-in's Passkey, when it could sign but is not in the chain yet: the target of
 * 「開啟這把 Passkey 的簽署」. Null when it already signs, cannot sign, or is unknown.
 */
export async function signInPasskeyToEnable(
  chain: Pick<DeviceChain, "keys"> | null,
): Promise<{ passkeyId: string } | null> {
  const credentialId = (await readSession().catch(() => undefined))?.assertion?.credentialId;
  if (!credentialId) return null;
  if (
    chain?.keys.some(
      (key) => key.kind === "PASSKEY" && !key.revokedAt && key.credentialId === credentialId,
    )
  )
    return null;
  const passkey = (await getPasskeys().catch(() => [])).find(
    (item) => item.credentialId === credentialId,
  );
  return passkey && passkeyCanSign(passkey) ? { passkeyId: passkey.id } : null;
}

/** `signInPasskeyToEnable`, read while `active` (a ceremony that found the Passkey does not sign). */
export function useSignInPasskeyToEnable(active: boolean) {
  const [found, setFound] = useState<{ passkeyId: string } | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void signInPasskeyToEnable(null).then((value) => live && setFound(value));
    return () => {
      live = false;
    };
  }, [active]);
  return active ? found : null;
}

/** Where 「開啟這把 Passkey 的簽署」 goes: the Passkey's page, which opens 開啟簽署 by itself. */
export const enableSigningHref = (passkeyId: string) => `/security/passkeys/${passkeyId}?sign=1`;
