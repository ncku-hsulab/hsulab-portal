import {
  Activity,
  AppWindow,
  ClipboardList,
  Gauge,
  LayoutGrid,
  Network,
  Server,
  Shield,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

export type RoutePath =
  | "/apps"
  | "/account"
  | "/security"
  | "/admin/users"
  | "/admin/apps"
  | "/admin/routes"
  | "/admin/sync"
  | "/admin/infra"
  | "/admin/status"
  | "/admin/audit";

export type NavItem = { path: RoutePath; label: string; short: string; icon: LucideIcon };

export const memberNav: NavItem[] = [
  { path: "/apps", label: "我的應用", short: "應用", icon: LayoutGrid },
  { path: "/account", label: "我的帳號", short: "帳號", icon: UserRound },
  { path: "/security", label: "帳號安全", short: "安全", icon: Shield },
];

export const adminNav: NavItem[] = [
  { path: "/admin/users", label: "帳號與角色", short: "帳號", icon: UsersRound },
  { path: "/admin/apps", label: "應用目錄", short: "目錄", icon: AppWindow },
  { path: "/admin/routes", label: "路由草稿", short: "路由", icon: Network },
  { path: "/admin/sync", label: "同步中心", short: "同步", icon: Activity },
  { path: "/admin/infra", label: "基礎設施", short: "設施", icon: Server },
  { path: "/admin/status", label: "服務狀態", short: "狀態", icon: Gauge },
  { path: "/admin/audit", label: "稽核紀錄", short: "稽核", icon: ClipboardList },
];

const allPaths = [...memberNav, ...adminNav].map((item) => item.path);

export function currentRoute(): RoutePath {
  return allPaths.find((path) => path === window.location.pathname) ?? "/apps";
}

export function routeLabel(path: RoutePath): string {
  return [...memberNav, ...adminNav].find((item) => item.path === path)?.label ?? "單一入口";
}
