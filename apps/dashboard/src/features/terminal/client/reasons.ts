import { isConnectError } from "@/features/connect/api/request";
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
  target_unverified: "target-unverified",
  handshake: "refused",
  invalid_config: "refused",
  browser_key_closed: "expired",
  browser_key_expired: "expired",
  browser_key_unknown: "revoked",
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

/** A failure before the stream opens: Connect's answers, or no answer at all. */
export function reasonOfFailure(failure: unknown): DisconnectReason {
  if (failure instanceof TargetUnverified) return "target-unverified";
  if (isConnectError(failure)) {
    if (failure.unreachable) return "network";
    if (failure.code === "session_key_stale" || failure.code === "issued_at_not_recent")
      return "expired";
    if (failure.code === "session_key_revoked" || failure.code === "passkey_not_in_chain")
      return "revoked";
    return "refused";
  }
  if (failure instanceof TypeError) return "network";
  return "refused";
}
