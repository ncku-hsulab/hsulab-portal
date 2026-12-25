import type { Passkey } from "@/api/contract";
import type { PasskeyToLink } from "../api/client";

/** A Portal passkey as Connect's link draft takes it: its COSE public key and credential ID. */
export function linkablePasskey(passkey: Passkey): PasskeyToLink {
  return {
    label: passkey.nickname ?? passkey.provider?.name ?? "Passkey",
    publicKey: passkey.publicKey,
    credentialId: passkey.credentialId,
  };
}

/**
 * Whether Connect can verify this Passkey's signatures (ES256 or EdDSA; Portal's `canSign`). A
 * record without the field (an older Portal) counts as able. Pure, for tests.
 */
export const passkeyCanSign = (passkey: Pick<Passkey, "canSign"> & { canSign?: boolean }) =>
  passkey.canSign !== false;
