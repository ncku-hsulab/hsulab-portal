import { popupFeatures, RETURN_KEY, terminalUrl } from "./url";

/**
 * Opening the terminal from a machine page: the one rule for whether it can open, and the two
 * ways in (this tab, or a pop-out window). Shared by the SSH tab and the machine's header, so
 * they never disagree about when 「終端機」 is available.
 */

export type TerminalAvailability = "ready" | "offline" | "no-ssh";

/**
 * Ready when the machine is online, SSH is on for it, and the viewer has at least one login
 * account on it (`sshLogin`, the same rule as `POST /ssh/certificates`). Connect and hsulabd
 * enforce it again; this only decides what the page offers.
 */
export function terminalAvailability({
  online,
  sshEnabled,
  accounts,
}: {
  online: boolean;
  sshEnabled: boolean;
  accounts: number;
}): TerminalAvailability {
  if (!sshEnabled || accounts === 0) return "no-ssh";
  return online ? "ready" : "offline";
}

/**
 * Why 「終端機」 cannot open right now, in a few words (the header's tooltip and the SSH tab's
 * value), or null when it can. Same rule as `terminalAvailability`.
 */
export function terminalBlockedReason({
  online,
  sshEnabled,
  accounts,
}: {
  online: boolean;
  sshEnabled: boolean;
  accounts: number;
}): string | null {
  if (!sshEnabled) return "SSH 已關閉";
  if (accounts === 0) return "沒有可登入的本機帳號";
  if (!online) return "機器離線";
  return null;
}

/** The terminal's URL for a machine, coming back to `back` (the machine's SSH page). */
export const terminalHref = (machine: string, back: string) => terminalUrl({ machine, back });

/**
 * Same-tab handoff: notes the machine page first, so the terminal's ‹ goes back to this entry
 * instead of opening the page again. Storage blocked: the terminal replaces the page instead.
 */
export function openTerminalHere(machine: string, back: string): void {
  try {
    sessionStorage.setItem(RETURN_KEY, back);
  } catch {
    // Storage blocked: the terminal opens this page again instead.
  }
  window.location.assign(terminalHref(machine, back));
}

/** A pop-out window (desktop): the page stays where it is. */
export function openTerminalWindow(machine: string, back: string): void {
  window.open(terminalUrl({ machine, back, popup: true }), "_blank", popupFeatures(window.screen));
}
