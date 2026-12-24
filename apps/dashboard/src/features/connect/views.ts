/**
 * HsuLab Connect's pages in the URL (proposal §1.2). Machines are addressed by their name, a
 * DNS label people can read and share; an old name keeps working for 30 days (D9).
 */

export type MachineScope = "mine" | "all";
export type MachinePage =
  | "overview"
  | "services"
  | "service"
  | "access"
  | "history"
  | "admins"
  | "ssh"
  | "confirm"
  | "people"
  | "person"
  | "activity"
  | "settings"
  | "handover";

export type ConnectView =
  | { name: "network" }
  | { name: "services" }
  /** 檢查存取, for administrators in the console. */
  | { name: "check" }
  | { name: "machines"; scope: MachineScope }
  | { name: "add" }
  | { name: "enroll"; code: string }
  | { name: "requests"; box: "incoming" | "outgoing" }
  | { name: "request"; id: string }
  /** Approve a signature another of the person's devices asked for (PROTOCOL.md 12.3.6). */
  | { name: "approve"; id: string }
  | { name: "machine"; machine: string; page: MachinePage; cid?: string; service?: string };

/** 我的工作區 › HsuLab Connect, or 管理主控台 › HsuLab Connect (all machines). */
export type ConnectBase = "/connect" | "/admin/connect";
const BASE = "/connect";
const CONSOLE = "/admin/connect";
const pages: readonly MachinePage[] = ["services", "access", "ssh", "activity", "settings"];
const label = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
const uuid = /^[0-9a-f-]{36}$/;

export function parseConnectView(
  pathname: string,
  search = "",
  base: ConnectBase = BASE,
): ConnectView {
  const parts = pathname.slice(base.length).split("/").filter(Boolean);
  if (parts[0] === "network") return { name: "network" };
  if (base === CONSOLE && parts[0] === "check") return { name: "check" };
  // The console has the lab-wide list and the machines' pages; the rest is the workspace's.
  if (base === CONSOLE && parts[0] !== "m") return { name: "machines", scope: "all" };
  if (parts[0] === "services") return { name: "services" };
  if (parts[0] === "add") return { name: "add" };
  if (parts[0] === "enroll")
    return { name: "enroll", code: new URLSearchParams(search).get("code") ?? "" };
  if (parts[0] === "approve" && parts[1] && uuid.test(parts[1]))
    return { name: "approve", id: parts[1] };
  if (parts[0] === "requests") {
    if (parts[1] === "sent") return { name: "requests", box: "outgoing" };
    if (parts[1] && uuid.test(parts[1])) return { name: "request", id: parts[1] };
    return { name: "requests", box: "incoming" };
  }
  if (parts[0] === "m" && parts[1] && label.test(parts[1])) {
    const machine = parts[1];
    if (parts[2] === "services" && parts[3] && label.test(parts[3]))
      return { name: "machine", machine, page: "service", service: parts[3] };
    if (parts[2] === "access" && parts[3] === "history")
      return { name: "machine", machine, page: "history" };
    if (parts[2] === "access" && parts[3] === "admins")
      return { name: "machine", machine, page: "admins" };
    // One person or role: its id is the last part (the same slot a confirmation id uses).
    if (parts[2] === "access" && parts[3] && uuid.test(parts[3]))
      return { name: "machine", machine, page: "person", cid: parts[3] };
    // I4: the CLI without a TTY prints this page for the person to approve an account creation.
    // It is a page under SSH (the approval link is kept as printed).
    if (parts[2] === "accounts" && parts[3] === "confirm" && parts[4] && uuid.test(parts[4]))
      return { name: "machine", machine, page: "confirm", cid: parts[4] };
    // 可登入的人 is a page under SSH; the old 本機帳號 and 自動建立的帳號 addresses land there.
    if (parts[2] === "accounts" || (parts[2] === "ssh" && parts[3] === "people"))
      return { name: "machine", machine, page: "people" };
    if (parts[2] === "settings" && parts[3] === "handover")
      return { name: "machine", machine, page: "handover" };
    const page = pages.find((value) => value === parts[2]);
    return { name: "machine", machine, page: page ?? "overview" };
  }
  return { name: "machines", scope: "mine" };
}

export function connectPath(view: ConnectView, base: ConnectBase = BASE): string {
  switch (view.name) {
    case "network":
      return base + "/network";
    case "check":
      return `${CONSOLE}/check`;
    case "services":
      return `${BASE}/services`;
    case "machines":
      return view.scope === "all" ? CONSOLE : BASE;
    case "add":
      return `${BASE}/add`;
    case "enroll":
      return view.code ? `${BASE}/enroll?code=${encodeURIComponent(view.code)}` : `${BASE}/enroll`;
    case "requests":
      return view.box === "incoming" ? `${BASE}/requests` : `${BASE}/requests/sent`;
    case "request":
      return `${BASE}/requests/${view.id}`;
    case "approve":
      return `${BASE}/approve/${view.id}`;
    case "machine": {
      const root = `${base}/m/${view.machine}`;
      if (view.page === "overview") return root;
      if (view.page === "history") return `${root}/access/history`;
      if (view.page === "admins") return `${root}/access/admins`;
      if (view.page === "handover") return `${root}/settings/handover`;
      if (view.page === "service") return `${root}/services/${view.service ?? ""}`;
      if (view.page === "confirm") return `${root}/accounts/confirm/${view.cid ?? ""}`;
      if (view.page === "people") return `${root}/ssh/people`;
      if (view.page === "person") return `${root}/access/${view.cid ?? ""}`;
      return `${root}/${view.page}`;
    }
  }
}

/**
 * The depth of a view in Connect's page stage: the lists 0, a machine (any of its pages: they
 * are stages of their own inside it) and 加入機器 1, a request 2.
 */
export function connectDepth(view: ConnectView): number {
  if (["network", "services", "check", "machines", "requests"].includes(view.name)) return 0;
  if (view.name === "request" || view.name === "approve") return 2;
  return 1;
}

/** Views a section renders itself; others (enrollment, requests) belong to the workspace. */
export const inConsole = (view: ConnectView) =>
  view.name === "network" ||
  view.name === "check" ||
  view.name === "machine" ||
  (view.name === "machines" && view.scope === "all");

/** Where 「‹」 leads. */
export function parentView(view: ConnectView): ConnectView {
  if (view.name === "machine") {
    if (view.page === "history" || view.page === "admins" || view.page === "person")
      return { name: "machine", machine: view.machine, page: "access" };
    if (view.page === "service")
      return { name: "machine", machine: view.machine, page: "services" };
    if (view.page === "confirm" || view.page === "people")
      return { name: "machine", machine: view.machine, page: "ssh" };
    if (view.page !== "overview") return { ...view, page: "overview" };
  }
  if (view.name === "request") return { name: "requests", box: "incoming" };
  return { name: "machines", scope: "mine" };
}

/** The nested-pages hook needs both functions stable and pathname-only parsing. */
export const parseFromLocation = (pathname: string) =>
  parseConnectView(pathname, window.location.search);
export const parseConsoleLocation = (pathname: string) =>
  parseConnectView(pathname, window.location.search, CONSOLE);
export const consolePath = (view: ConnectView) => connectPath(view, CONSOLE);

/** Each machine page's name: its tab, its header below a tab, and the route table. */
export const machinePageLabels: Record<MachinePage, string> = {
  overview: "概覽",
  services: "對外網址",
  service: "服務",
  access: "分享",
  history: "簽署紀錄",
  admins: "Portal 管理員",
  ssh: "SSH 與終端機",
  confirm: "建立本機帳號",
  people: "可登入的人",
  person: "使用權限",
  activity: "活動",
  settings: "設定",
  handover: "移交",
};
