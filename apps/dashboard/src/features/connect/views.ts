/**
 * HsuLab Connect's pages in the URL (proposal §1.2). Machines are addressed by their name, a
 * DNS label people can read and share; an old name keeps working for 30 days (D9).
 */

export type MachineScope = "mine" | "shared" | "all";
export type MachinePage =
  | "overview"
  | "services"
  | "access"
  | "history"
  | "ssh"
  | "accounts"
  | "confirm"
  | "activity"
  | "settings";

export type ConnectView =
  | { name: "machines"; scope: MachineScope }
  | { name: "add" }
  | { name: "enroll"; code: string }
  | { name: "requests"; box: "incoming" | "outgoing" }
  | { name: "request"; id: string }
  | { name: "machine"; machine: string; page: MachinePage; cid?: string };

const BASE = "/connect";
const pages: readonly MachinePage[] = [
  "services",
  "access",
  "ssh",
  "accounts",
  "activity",
  "settings",
];
const label = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
const uuid = /^[0-9a-f-]{36}$/;

export function parseConnectView(pathname: string, search = ""): ConnectView {
  const parts = pathname.slice(BASE.length).split("/").filter(Boolean);
  if (parts[0] === "shared") return { name: "machines", scope: "shared" };
  if (parts[0] === "all") return { name: "machines", scope: "all" };
  if (parts[0] === "add") return { name: "add" };
  if (parts[0] === "enroll")
    return { name: "enroll", code: new URLSearchParams(search).get("code") ?? "" };
  if (parts[0] === "requests") {
    if (parts[1] === "sent") return { name: "requests", box: "outgoing" };
    if (parts[1] && uuid.test(parts[1])) return { name: "request", id: parts[1] };
    return { name: "requests", box: "incoming" };
  }
  if (parts[0] === "m" && parts[1] && label.test(parts[1])) {
    const machine = parts[1];
    if (parts[2] === "access" && parts[3] === "history")
      return { name: "machine", machine, page: "history" };
    // I4: the CLI without a TTY prints this page for the person to approve an account creation.
    if (parts[2] === "accounts" && parts[3] === "confirm" && parts[4] && uuid.test(parts[4]))
      return { name: "machine", machine, page: "confirm", cid: parts[4] };
    const page = pages.find((value) => value === parts[2]);
    return { name: "machine", machine, page: page ?? "overview" };
  }
  return { name: "machines", scope: "mine" };
}

export function connectPath(view: ConnectView): string {
  switch (view.name) {
    case "machines":
      return view.scope === "mine" ? BASE : `${BASE}/${view.scope}`;
    case "add":
      return `${BASE}/add`;
    case "enroll":
      return view.code ? `${BASE}/enroll?code=${encodeURIComponent(view.code)}` : `${BASE}/enroll`;
    case "requests":
      return view.box === "incoming" ? `${BASE}/requests` : `${BASE}/requests/sent`;
    case "request":
      return `${BASE}/requests/${view.id}`;
    case "machine": {
      const root = `${BASE}/m/${view.machine}`;
      if (view.page === "overview") return root;
      if (view.page === "history") return `${root}/access/history`;
      if (view.page === "confirm") return `${root}/accounts/confirm/${view.cid ?? ""}`;
      return `${root}/${view.page}`;
    }
  }
}

/** List 0 → machine 1 → sub-page 2, for the slide direction. */
export function connectDepth(view: ConnectView): number {
  if (view.name === "machines") return 0;
  if (view.name === "machine")
    return view.page === "overview"
      ? 1
      : view.page === "history" || view.page === "confirm"
        ? 3
        : 2;
  if (view.name === "request") return 2;
  return 1;
}

/** Where 「‹」 leads. */
export function parentView(view: ConnectView): ConnectView {
  if (view.name === "machine") {
    if (view.page === "history") return { ...view, page: "access" };
    if (view.page === "confirm")
      return { name: "machine", machine: view.machine, page: "accounts" };
    if (view.page !== "overview") return { ...view, page: "overview" };
  }
  if (view.name === "request") return { name: "requests", box: "incoming" };
  return { name: "machines", scope: "mine" };
}

/** The nested-pages hook needs both functions stable and pathname-only parsing. */
export const parseFromLocation = (pathname: string) =>
  parseConnectView(pathname, window.location.search);
