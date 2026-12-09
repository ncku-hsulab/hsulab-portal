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

/**
 * A terminal window of its own (desktop), one per machine: opening the same machine again
 * focuses its window instead of starting a second session. The window is looked up by name
 * first (an empty URL never navigates an open window), so a reload of this page still finds it.
 * A blocked pop-up opens the terminal in this tab instead.
 */
export function openTerminalWindow(machine: string, back: string): void {
  const opened = window.open("", `hsulab-terminal-${machine}`, popupFeatures(window.screen));
  if (!opened) return openTerminalHere(machine, back);
  let fresh = true;
  try {
    fresh = opened.location.href === "about:blank";
  } catch {
    // Not readable: treat it as new.
  }
  if (fresh) opened.location.replace(terminalUrl({ machine, back, popup: true }));
  opened.focus();
}

/**
 * Whether the terminal opens in its own window: a desktop browser with a mouse. Phones, tablets
 * and the installed app keep it in the same window, like any other screen of the app.
 */
export function terminalOpensWindow(): boolean {
  if (typeof window === "undefined") return false;
  const query = (media: string) => window.matchMedia(media).matches;
  return (
    query("(pointer: fine)") &&
    query("(min-width: 1024px)") &&
    !query("(display-mode: standalone)") &&
    !query("(display-mode: window-controls-overlay)")
  );
}

/** Opens a machine's terminal the way this device does (`terminalOpensWindow`). */
export function openTerminal(machine: string, back: string): void {
  if (terminalOpensWindow()) openTerminalWindow(machine, back);
  else openTerminalHere(machine, back);
}
