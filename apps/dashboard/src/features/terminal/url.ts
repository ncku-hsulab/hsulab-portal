/**
 * The terminal document's URL (`/terminal.html`, its own top-level page: PROTOCOL.md 12.8) and
 * the way back. The machine page links here; the terminal reads its parameters from here.
 */

export const TERMINAL_PATH = "/terminal.html";

const label = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
/** A POSIX login name, as hsulabd accepts it. */
const account = /^[a-z_][a-z0-9_.-]{0,31}\$?$/i;
/**
 * Any page of a machine in either context can be the way back (its path only: no dots, queries or
 * other origins, so it is never an open redirect). The machine name is checked against the
 * terminal's machine in `parseTerminalParams`.
 */
const backPath =
  /^\/(admin\/)?connect\/m\/[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?(\/[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?)+$/;

export type TerminalParams = {
  machine: string;
  account: string | null;
  /** The machine page to go back to (validated: never an open redirect). */
  back: string;
  /** Opened as a pop-out window: the back button closes it. */
  popup: boolean;
};

export const machineSshPath = (machine: string) => `/connect/m/${machine}/ssh`;

export function terminalUrl({
  machine,
  account: login,
  back,
  popup = false,
}: {
  machine: string;
  account?: string | null;
  back?: string;
  popup?: boolean;
}): string {
  const query = new URLSearchParams({ machine });
  if (login) query.set("account", login);
  if (back && back !== machineSshPath(machine) && backPath.test(back)) query.set("back", back);
  if (popup) query.set("popup", "1");
  return `${TERMINAL_PATH}?${query}`;
}

/** Null when the machine is missing or not a machine name. */
export function parseTerminalParams(search: string): TerminalParams | null {
  const query = new URLSearchParams(search);
  const machine = query.get("machine") ?? "";
  if (!label.test(machine)) return null;
  const login = query.get("account");
  const back = query.get("back");
  return {
    machine,
    account: login && account.test(login) ? login : null,
    back:
      back && backPath.test(back) && back.includes(`/m/${machine}/`)
        ? back
        : machineSshPath(machine),
    popup: query.get("popup") === "1",
  };
}

/** The pop-out window's size: about 100 × 30 cells, never larger than the screen. */
export function popupFeatures(screen: { availWidth: number; availHeight: number }): string {
  const width = Math.min(960, screen.availWidth - 40);
  const height = Math.min(640, screen.availHeight - 80);
  const left = Math.max(0, Math.round((screen.availWidth - width) / 2));
  const top = Math.max(0, Math.round((screen.availHeight - height) / 3));
  // No noopener: the machine page finds this window again by name (one window per machine).
  return `popup,width=${width},height=${height},left=${left},top=${top}`;
}

/** Same-tab handoff: the machine page notes itself, so 「‹」 can go back instead of forward. */
export const RETURN_KEY = "hsulab.terminal.return";
