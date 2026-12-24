/**
 * The dashboard's top-level pages: their paths, names and who may open them. The sidebar tree,
 * the two contexts (我的工作區 / 管理主控台) and breadcrumbs live in ./navigation.
 */

export type RoutePath =
  | "/"
  | "/status"
  | "/cli"
  | "/cli/devices"
  | "/mailbox"
  | "/announcements"
  | "/account"
  | "/account/notifications"
  | "/nas"
  | "/notifications"
  | "/security"
  | "/security/passkeys"
  | "/security/authenticator"
  | "/security/linked"
  | "/security/sessions"
  | "/security/cli-sessions"
  | "/security/tokens"
  | "/security/apps"
  | "/services/apps"
  | "/admin"
  | "/admin/users"
  | "/admin/apps"
  | "/admin/connect"
  | "/admin/mailboxes"
  | "/admin/system"
  | "/admin/nas"
  | "/admin/tokens"
  | "/admin/sync"
  | "/admin/audit"
  | "/admin/notifications"
  | "/docs"
  | "/connect"
  | "/security/devices";

const labels: Record<RoutePath, string> = {
  "/": "應用",
  "/status": "服務狀態",
  "/cli": "hsulab-cli",
  "/cli/devices": "裝置",
  "/mailbox": "收件匣",
  "/announcements": "公告",
  "/account": "個人設定",
  "/account/notifications": "通知設定",
  "/nas": "NAS",
  "/notifications": "通知",
  "/security": "帳號安全",
  "/security/passkeys": "Passkey",
  "/security/authenticator": "驗證器與復原碼",
  "/security/linked": "連結的帳號",
  "/security/sessions": "登入裝置",
  "/security/tokens": "權杖",
  "/security/cli-sessions": "CLI 登入",
  "/security/apps": "授權的應用",
  "/services/apps": "我的應用",
  "/admin": "管理總覽",
  "/admin/users": "成員",
  "/admin/apps": "應用目錄",
  "/admin/connect": "HsuLab Connect",
  "/admin/mailboxes": "信箱管理",
  "/admin/system": "系統設定",
  "/admin/nas": "NAS 帳號",
  "/admin/tokens": "權杖",
  "/admin/sync": "同步中心",
  "/admin/audit": "稽核紀錄",
  "/admin/notifications": "通知紀錄",
  "/docs": "說明文件",
  "/connect": "HsuLab Connect",
  "/security/devices": "核准新電腦",
};

const allPaths = Object.keys(labels) as RoutePath[];
export const isRoutePath = (path: string): path is RoutePath =>
  allPaths.some((value) => value === path);

/** Members (and admins) may use 實驗室服務 and 服務狀態. */
export const canUseServices = (roles: readonly string[]) =>
  roles.includes("admin") || roles.includes("member");

const serviceRoutes = new Set<RoutePath>(["/services/apps", "/connect", "/status"]);

/** 管理主控台: `/admin` and everything below it. */
export const isConsoleRoute = (route: string) => route === "/admin" || route.startsWith("/admin/");

/**
 * Who may open a page. The server enforces the same rules on every read and change; this only
 * keeps members from landing on console pages that would fail.
 */
export function canOpenRoute(route: RoutePath, roles: readonly string[]): boolean {
  if (roles.includes("admin")) return true;
  if (isConsoleRoute(route)) return false;
  if (serviceRoutes.has(route)) return canUseServices(roles);
  return true;
}

/** Sections whose own sub-pages live under their path (e.g. /admin/routes/a/<id>). */
const nestedSections: RoutePath[] = [
  "/mailbox",
  "/announcements",
  "/notifications",
  "/nas",
  // 通知設定 › 紀錄: /account/notifications/history.
  "/account/notifications",
  "/security/passkeys",
  // 登入裝置 › 全部登入裝置: /security/sessions/all.
  "/security/sessions",
  "/admin/users",
  "/services/apps",
  "/admin/apps",
  "/admin/connect",
  "/admin/mailboxes",
  "/admin/nas",
  "/admin/system",
  "/security/tokens",
  "/security/cli-sessions",
  "/admin/tokens",
  "/status",
  "/connect",
  "/security/devices",
];

/** The page a path belongs to: itself, or the section whose sub-page it is. */
export function routeOf(pathname: string): RoutePath {
  return (
    allPaths.find((value) => value === pathname) ??
    nestedSections.find((section) => pathname.startsWith(`${section}/`)) ??
    "/"
  );
}

export const currentRoute = (): RoutePath => routeOf(window.location.pathname);

/**
 * Paths that moved with the console split (2026-12-02). Members' 應用目錄 and 應用路由 now live
 * under 實驗室服務; Connect's lab-wide list lives in the console; /apps is the home page. Returns the new path (with its
 * sub-path and query), or null when the path stays.
 */
export function redirectFor(pathname: string, roles: readonly string[]): string | null {
  const admin = roles.includes("admin");
  // The launcher is the home page (2026-12-02): /apps is its old address.
  if (pathname === "/apps" || pathname === "/apps/") return "/";
  // NAS became a page of its own and 授權的應用 part of 帳號安全 (2026-12-25). Notifications sent
  // before still link here for the 30 days they are kept.
  if (pathname === "/account/nas" || pathname.startsWith("/account/nas/"))
    return pathname.slice("/account".length);
  if (pathname === "/account/apps") return "/security/apps";
  // 分享給我 became part of 服務 (2026-12-25); notifications sent before link to it as well.
  if (pathname === "/connect/shared") return "/connect/services";
  // 簽名裝置 joined Passkey (2026-12-04). Released hsulab (≤ v0.1.11) still opens
  // /security/signing/link/<code> and ?key=: this redirect can go once a newer CLI has been out
  // for a while.
  if (pathname === "/security/signing/link" || pathname.startsWith("/security/signing/link/"))
    return "/security/devices" + pathname.slice("/security/signing".length);
  if (pathname === "/security/signing" || pathname.startsWith("/security/signing/"))
    return "/security/passkeys";
  // 應用路由 is gone from the sidebar (2026-12-04): 自架服務 are apps like the others. The list
  // opens the app list filtered to them, a route's pages its app's pages, 網段 系統設定.
  // These redirects can go once old links and bookmarks have had time to fade.
  const routes = routeRedirect(pathname, admin);
  if (routes) return routes;
  const moved: [from: string, to: string][] = admin
    ? [["/connect/all", "/admin/connect"]]
    : [
        ["/admin/apps", "/services/apps"],
        ["/connect/all", "/connect"],
      ];
  for (const [from, to] of moved)
    if (pathname === from || pathname.startsWith(`${from}/`))
      return from === "/connect/all" ? to : to + pathname.slice(from.length);
  return null;
}

/** The old 應用路由 paths (/services/routes, /admin/routes) and where each now lives. */
function routeRedirect(pathname: string, admin: boolean): string | null {
  for (const from of ["/services/routes", "/admin/routes"] as const) {
    if (pathname !== from && !pathname.startsWith(`${from}/`)) continue;
    const apps = from === "/admin/routes" && admin ? "/admin/apps" : "/services/apps";
    const rest = pathname.slice(from.length);
    if (rest === "/networks" || rest.startsWith("/networks/"))
      return admin ? "/admin/system/networks" : apps;
    if (rest === "/new" || rest.startsWith("/new/")) return `${apps}/new/route`;
    if (rest.startsWith("/a/")) return apps + rest;
    return `${apps}?kind=route`;
  }
  return null;
}

/** A redirect target with the query the old URL carried (the target's own query wins). */
export function withQuery(target: string, query: string): string {
  const [path = "", own = ""] = target.split("?");
  const merged = new URLSearchParams(query);
  for (const [key, value] of new URLSearchParams(own)) merged.set(key, value);
  const text = merged.toString();
  return text ? `${path}?${text}` : path;
}

/**
 * `LOCATION_CHANGED`: fired after the app changes the URL itself, so nested sections can follow
 * it. `PATH_CHANGED`: fired after a section moves between its own sub-pages, so the shell's nav
 * can follow. Shared with the library's `useNestedPages`.
 */
export { LOCATION_CHANGED, PATH_CHANGED } from "@ncku-hsulab/ui/navigation/events";

/**
 * Pages that share one header and sub-nav (帳號安全, 個人設定, hsulab-cli): moving between their
 * tabs keeps the section mounted, so the page does not slide or reload.
 */
const sections = ["/security", "/account", "/cli"] as const;

/** The section a page belongs to, or the page itself. */
export function sectionOf(route: RoutePath): string {
  return sections.find((section) => route === section || route.startsWith(`${section}/`)) ?? route;
}

export function routeLabel(path: RoutePath): string {
  return labels[path] ?? "單一入口";
}
