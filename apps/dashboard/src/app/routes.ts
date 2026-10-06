import {
  AppWindow,
  LayoutGrid,
  Mail,
  Network,
  Settings2,
  Shield,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type RoutePath =
  | "/apps"
  | "/mailbox"
  | "/account"
  | "/security"
  | "/security/passkeys"
  | "/security/authenticator"
  | "/security/linked"
  | "/security/sessions"
  | "/admin/users"
  | "/admin/apps"
  | "/admin/routes"
  | "/admin/system"
  | "/admin/sync"
  | "/admin/infra"
  | "/admin/status"
  | "/admin/audit";

export type NavItem = { path: RoutePath; label: string; short: string; icon: LucideIcon };

/** First-level pages, shown in the sidebar and tab bar. */
export const memberNav: NavItem[] = [
  { path: "/apps", label: "應用列表", short: "應用", icon: LayoutGrid },
  { path: "/mailbox", label: "收件匣", short: "信箱", icon: Mail },
  { path: "/account", label: "我的帳號", short: "帳號", icon: UserRound },
  { path: "/security", label: "帳號安全", short: "安全", icon: Shield },
];

export const adminNav: NavItem[] = [
  { path: "/admin/users", label: "帳號與角色", short: "帳號", icon: UsersRound },
  { path: "/admin/apps", label: "應用目錄", short: "目錄", icon: AppWindow },
  { path: "/admin/routes", label: "應用路由", short: "路由", icon: Network },
  { path: "/admin/system", label: "系統", short: "系統", icon: Settings2 },
];

/** Second-level pages: reached from a list on their parent, with a way back to it. */
export const parentOf: Partial<Record<RoutePath, RoutePath>> = {
  "/security/passkeys": "/security",
  "/security/authenticator": "/security",
  "/security/linked": "/security",
  "/security/sessions": "/security",
  "/admin/sync": "/admin/system",
  "/admin/infra": "/admin/system",
  "/admin/status": "/admin/system",
  "/admin/audit": "/admin/system",
};

const labels: Record<RoutePath, string> = {
  "/apps": "應用列表",
  "/mailbox": "收件匣",
  "/account": "我的帳號",
  "/security": "帳號安全",
  "/security/passkeys": "Passkey",
  "/security/authenticator": "驗證器與復原碼",
  "/security/linked": "連結的帳號",
  "/security/sessions": "登入裝置",
  "/admin/users": "帳號與角色",
  "/admin/apps": "應用目錄",
  "/admin/routes": "應用路由",
  "/admin/system": "系統",
  "/admin/sync": "同步中心",
  "/admin/infra": "基礎設施",
  "/admin/status": "服務狀態",
  "/admin/audit": "稽核紀錄",
};

const allPaths = Object.keys(labels) as RoutePath[];
export const isRoutePath = (path: string): path is RoutePath =>
  allPaths.some((value) => value === path);

/** Sections whose own sub-pages live under their path (e.g. /admin/routes/r/<id>). */
const nestedSections: RoutePath[] = ["/admin/routes"];

export function currentRoute(): RoutePath {
  const path = window.location.pathname;
  return (
    allPaths.find((value) => value === path) ??
    nestedSections.find((section) => path.startsWith(`${section}/`)) ??
    "/apps"
  );
}

/** Fired after the app changes the URL itself, so nested sections can follow it. */
export const LOCATION_CHANGED = "hsulab:location";

export function routeLabel(path: RoutePath): string {
  return labels[path] ?? "單一入口";
}

/** How deep a page sits, so moving between pages can slide in the right direction. */
export const depthOf = (path: RoutePath) => (parentOf[path] ? 1 : 0);

/** The first-level page a route belongs to (itself, or its parent). */
export const sectionOf = (path: RoutePath): RoutePath => parentOf[path] ?? path;
