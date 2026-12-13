import { isConnectError } from "@/features/connect/api/request";
import { SigningError } from "@/features/connect/signing/document";
import type { DisconnectReason } from "../session";

/**
 * How a closed session is worded. The WASM client reports `closed` with a detail: its own codes,
 * or the relay's close reason (PROTOCOL.md 12.8 "Details settled at implementation").
 */
const byDetail: Record<string, DisconnectReason> = {
  closed: "closed",
  network: "network",
  shutdown: "network",
  host_key: "host-key",
  host_keys_unsupported: "host-keys-unsupported",
  target_unverified: "target-unverified",
  handshake: "refused",
  invalid_config: "refused",
  browser_key_closed: "expired",
  browser_key_expired: "expired",
  // The relay does not know this browser's key: its Passkey is not a signer (or no longer is).
  browser_key_unknown: "not-signer",
  revoked: "revoked",
  reduced: "revoked",
  removed: "revoked",
  user_disabled: "revoked",
  target_offline: "offline",
  target_unknown: "offline",
};

export const reasonOfDetail = (detail: string | undefined): DisconnectReason =>
  (detail && byDetail[detail]) || "refused";

/**
 * The machine's genesis cannot be checked before the client opens: it is missing, malformed, or
 * names no owner the page can anchor. The session is never opened (never retried).
 */
export class TargetUnverified extends Error {}

/**
 * Connect's answers that mean this sign-in's Passkey does not sign: the page offers the signer
 * Passkeys, another device and 開啟簽署 instead of a dead end.
 */
const notSignerCodes = new Set(["passkey_not_in_chain"]);

export const browserKeyUnavailable = (failure: unknown) =>
  isConnectError(failure) &&
  (failure.code === "session_key_unknown" ||
    failure.code === "session_key_other_session" ||
    failure.code === "session_key_revoked");

/** Whether a failure means the sign-in's Passkey is not a signer (see `notSignerCodes`). */
export const isNotSigner = (failure: unknown) =>
  (isConnectError(failure) && notSignerCodes.has(failure.code ?? "")) ||
  (failure instanceof SigningError && failure.code === "not_in_chain");

/** A failure before the stream opens: Connect's answers, or no answer at all. */
export function reasonOfFailure(failure: unknown): DisconnectReason {
  if (failure instanceof TargetUnverified) return "target-unverified";
  if (isConnectError(failure)) {
    if (failure.unreachable) return "network";
    if (failure.code === "session_key_stale" || failure.code === "issued_at_not_recent")
      return "expired";
    if (notSignerCodes.has(failure.code ?? "")) return "not-signer";
    // The browser key was retired (a new sign-in, a stopped Passkey): verify again.
    if (browserKeyUnavailable(failure)) return "expired";
    return "refused";
  }
  if (failure instanceof TypeError) return "network";
  return "refused";
}
