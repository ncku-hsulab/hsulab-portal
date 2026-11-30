import {
  Activity,
  AppWindow,
  Cable,
  LayoutGrid,
  Mail,
  Mails,
  Network,
  Settings2,
  Shield,
  SquareTerminal,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type RoutePath =
  | "/apps"
  | "/status"
  | "/cli"
  | "/cli/devices"
  | "/mailbox"
  | "/account"
  | "/account/nas"
  | "/account/notifications"
  | "/notifications"
  | "/security"
  | "/security/passkeys"
  | "/security/authenticator"
  | "/security/linked"
  | "/security/sessions"
  | "/security/tokens"
  | "/admin/users"
  | "/admin/apps"
  | "/admin/routes"
  | "/admin/mailboxes"
  | "/admin/system"
  | "/admin/nas"
  | "/admin/tokens"
  | "/admin/sync"
  | "/admin/audit"
  | "/docs/gateway"
  | "/connect"
  | "/security/signing";

export type NavItem = {
  path: RoutePath;
  label: string;
  short: string;
  icon: LucideIcon;
  /** Left out of the phone tab bar, which is full; phones open it from the account menu. */
  tabBar?: false;
};

/** First-level pages, shown in the sidebar and tab bar. */
export const memberNav: NavItem[] = [
  { path: "/apps", label: "應用列表", short: "應用", icon: LayoutGrid },
  { path: "/mailbox", label: "收件匣", short: "信箱", icon: Mail },
  { path: "/account", label: "我的帳號", short: "帳號", icon: UserRound },
  { path: "/security", label: "帳號安全", short: "安全", icon: Shield },
  { path: "/cli", label: "hsulab-cli", short: "CLI", icon: SquareTerminal, tabBar: false },
];

/** The lab's shared services: members manage their own apps here, admins every app. */
export const serviceNav: NavItem[] = [
  { path: "/admin/apps", label: "應用目錄", short: "目錄", icon: AppWindow },
  { path: "/admin/routes", label: "應用路由", short: "路由", icon: Network },
  // Last, so it can appear once Connect answers without moving the entries above it.
  { path: "/connect", label: "HsuLab Connect", short: "Connect", icon: Cable },
];

/**
 * 實驗室服務 as the nav shows it: HsuLab Connect only once Connect has answered (internal testing,
 * 2026-11-30). Direct visits to /connect still open the section and its unavailable state.
 */
export const visibleServiceNav = (connect: "unknown" | "up" | "down"): NavItem[] =>
  connect === "up" ? serviceNav : serviceNav.filter((item) => item.path !== "/connect");

/**
 * 服務狀態 sits in the bottom group: last under 管理 for admins, on its own for members, who may
 * still open it (2026-11-30).
 */
export const statusNav: NavItem = {
  path: "/status",
  label: "服務狀態",
  short: "狀態",
  icon: Activity,
};

/** The bottom nav group: 管理 for admins (服務狀態 last), 其他 with 服務狀態 for members. */
export const bottomNav = (isAdmin: boolean): { title: string; items: NavItem[] } =>
  isAdmin
    ? { title: "管理", items: [...adminNav, statusNav] }
    : { title: "其他", items: [statusNav] };

/** Members (and admins) may use 實驗室服務 and 服務狀態; every other /admin page is for admins. */
export const canUseServices = (roles: readonly string[]) =>
  roles.includes("admin") || roles.includes("member");
export function canOpenRoute(route: RoutePath, roles: readonly string[]): boolean {
  if (roles.includes("admin")) return true;
  // 應用整合 is part of 應用路由: whoever may use the routes may read how to integrate.
  if (route === "/docs/gateway" || route === "/status") return canUseServices(roles);
  if (serviceNav.some((item) => item.path === route)) return canUseServices(roles);
  return !route.startsWith("/admin/");
}

export const adminNav: NavItem[] = [
  { path: "/admin/users", label: "帳號與角色", short: "帳號", icon: UsersRound },
  { path: "/admin/mailboxes", label: "信箱管理", short: "信箱", icon: Mails },
  { path: "/admin/system", label: "系統", short: "系統", icon: Settings2 },
];

/** Second-level pages: reached from a list on their parent, with a way back to it. */
export const parentOf: Partial<Record<RoutePath, RoutePath>> = {
  "/account/nas": "/account",
  "/account/notifications": "/account",
  "/admin/nas": "/admin/system",
  "/admin/tokens": "/admin/system",
  "/security/tokens": "/security",
  "/cli/devices": "/cli",
  "/security/passkeys": "/security",
  "/security/authenticator": "/security",
  "/security/linked": "/security",
  "/security/sessions": "/security",
  "/admin/sync": "/admin/system",
  "/admin/audit": "/admin/system",
  "/docs/gateway": "/admin/routes",
  "/security/signing": "/security",
};

const labels: Record<RoutePath, string> = {
  "/apps": "應用列表",
  "/status": "服務狀態",
  "/cli": "hsulab-cli",
  "/cli/devices": "裝置",
  "/mailbox": "收件匣",
  "/account": "我的帳號",
  "/account/nas": "NAS 帳號",
  "/account/notifications": "通知設定",
  "/notifications": "通知",
  "/security": "帳號安全",
  "/security/passkeys": "Passkey",
  "/security/authenticator": "驗證器與復原碼",
  "/security/linked": "連結的帳號",
  "/security/sessions": "登入裝置",
  "/security/tokens": "存取權杖",
  "/admin/users": "帳號與角色",
  "/admin/apps": "應用目錄",
  "/admin/routes": "應用路由",
  "/admin/mailboxes": "信箱管理",
  "/admin/system": "系統",
  "/admin/nas": "NAS 帳號管理",
  "/admin/tokens": "存取權杖",
  "/admin/sync": "同步中心",
  "/admin/audit": "稽核紀錄",
  "/docs/gateway": "應用整合",
  "/connect": "HsuLab Connect",
  "/security/signing": "簽名裝置",
};

const allPaths = Object.keys(labels) as RoutePath[];
export const isRoutePath = (path: string): path is RoutePath =>
  allPaths.some((value) => value === path);

/** Sections whose own sub-pages live under their path (e.g. /admin/routes/r/<id>). */
const nestedSections: RoutePath[] = [
  "/mailbox",
  "/account/nas",
  "/security/passkeys",
  "/admin/users",
  "/admin/apps",
  "/admin/routes",
  "/admin/mailboxes",
  "/admin/nas",
  "/security/tokens",
  "/admin/tokens",
  "/status",
  "/connect",
  "/security/signing",
];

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
