import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { useReauth } from "@/features/account/reauth/reauth-context";
import { registerPasskey } from "@/features/auth/lib/passkeys";

/*
 * The one way a page adds a Passkey (test/add-passkey.test.ts checks it). The new Passkey also joins
 * the person's HsuLab Connect chain, so it can sign at once (hsulab-connect PROTOCOL.md 12.35).
 */

/** Tries to let the new Passkey sign; whether it can now. Must never fail. */
type Join = (passkey: Passkey) => Promise<boolean>;

// Loaded when needed: most pages that add a Passkey have nothing else of Connect.
const joinNow: Join = (passkey) =>
  import("@/features/connect/signing-devices/join-chain")
    .then((module) => module.joinNewPasskey(passkey))
    .catch(() => false);

/** Adds a Passkey, after a verification when Portal asks. `signs` is for a flow that shows it; others go on. */
export function useAddPasskey(join: Join = joinNow) {
  const reauth = useReauth();
  return async (): Promise<{ passkey: Passkey; signs: Promise<boolean> }> => {
    // First and without an await before it: the browser's sheet opens inside the click (WebKit).
    const passkey = await reauth(registerPasskey);
    return { passkey, signs: join(passkey) };
  };
}

const JOIN_LATER = "hsulab:join-passkey";

/** For a session that cannot reach Connect (after an MFA reset): the Passkey joins after the next sign-in. */
export const joinAfterSignIn: Join = async ({ id }) => {
  try {
    localStorage.setItem(JOIN_LATER, id);
  } catch {
    // Blocked storage: its page still offers 開啟簽署.
  }
  return false;
};

function takeLatePasskey(): string | null {
  try {
    const id = localStorage.getItem(JOIN_LATER);
    localStorage.removeItem(JOIN_LATER);
    return id;
  } catch {
    return null;
  }
}

/** After a full sign-in: the Passkey that `joinAfterSignIn` left, when it is this account's. */
export async function joinLatePasskey(join: Join = joinNow): Promise<void> {
  const id = takeLatePasskey();
  if (!id) return;
  const passkey = (await getPasskeys().catch(() => [])).find((item) => item.id === id);
  if (passkey) await join(passkey);
}
