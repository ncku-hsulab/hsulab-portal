import {
  Activity,
  AppWindow,
  BookOpen,
  Bot,
  BellRing,
  Cable,
  ClipboardList,
  HardDrive,
  Inbox,
  Gauge,
  LayoutGrid,
  Megaphone,
  RefreshCcw,
  Settings2,
  Shield,
  SquareTerminal,
  UserRound,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { DOCS_SITE } from "@/features/docs/config";
import { canOpenRoute, isConsoleRoute, routeLabel, type RoutePath } from "./routes";

/**
 * Portal's console structure (docs/CONSOLE-IA.md §1–2): two contexts, each a sidebar tree of
 * products with one level of children, and the breadcrumbs and context switch derived from it.
 * Plain data and pure functions, so the routing and permission rules can be tested.
 */

export type ConsoleContext = "workspace" | "console";

export const contextLabel: Record<ConsoleContext, string> = {
  workspace: "我的工作區",
  console: "管理主控台",
};
export const contextDescription: Record<ConsoleContext, string> = {
  workspace: "你擁有、使用或被分享的資源",
  console: "所有成員的資源與實驗室設定",
};
export const contextHome: Record<ConsoleContext, RoutePath> = {
  workspace: "/",
  console: "/admin",
};

export type NavChild = {
  href: string;
  label: string;
  /** Shown under two products (簽名裝置): it never makes this product the active one. */
  alias?: boolean;
};
export type NavNode = {
  path: RoutePath;
  label: string;
  /**
   * Pages it holds that the sidebar does not list (none today): reached
   * from inside the product, with the product's breadcrumb and highlight.
   */
  pages?: RoutePath[];
  /** Phone tab bar label. */
  short: string;
  /**
   * Sections the product's phone tab also stands for (個人 holds 帳號安全, which is never a tab):
   * the tab stays selected there. The sidebar keeps them as products of their own.
   */
  tabHolds?: RoutePath[];
  icon: LucideIcon;
  children?: NavChild[];
  /** Shown only while HsuLab Connect answers (internal testing, 2026-11-30). */
  connect?: boolean;
  /**
   * The page draws its own sub-page navigation (SectionLayout: tabs, split view or drill-in), so
   * the sidebar does not repeat the children (2026-12-02: they showed twice at iPad widths).
   */
  ownNav?: true;
  /**
   * Opens another site in a new tab instead of a page (說明文件, 2026-12-07). `path` stays its
   * ID, so a phone tab chosen for it keeps working.
   */
  external?: string;
};
export type NavGroup = { title?: string; items: NavNode[] };

/** 說明文件: the docs site, in both sidebars and as a phone tab one may choose. */
const docsNode: NavNode = {
  path: "/docs",
  label: "說明文件",
  short: "說明",
  icon: BookOpen,
  external: DOCS_SITE,
};

/** Where a node leads: its page, or the other site it opens. */
export const nodeHref = (node: NavNode) => node.external ?? node.path;

const workspaceTree: NavGroup[] = [
  {
    items: [
      // The home page is the launcher (2026-12-02); it is in both sidebars.
      { path: "/", label: "應用", short: "應用", icon: LayoutGrid },
      {
        path: "/mailbox",
        label: "收件匣",
        short: "信箱",
        icon: Inbox,
        children: [
          { href: "/mailbox", label: "信件" },
          { href: "/notifications", label: "通知" },
        ],
      },
      { path: "/announcements", label: "公告", short: "公告", icon: Megaphone },
    ],
  },
  {
    title: "實驗室服務",
    items: [
      // Every app, 自架服務 included, is created and managed here (2026-12-04).
      {
        path: "/services/apps",
        label: "我的應用",
        // Not 「應用」: that is the launcher's tab.
        short: "我的應用",
        icon: AppWindow,
      },
      {
        path: "/connect",
        label: "HsuLab Connect",
        ownNav: true,
        short: "Connect",
        icon: Cable,
        connect: true,
        children: [
          { href: "/connect", label: "機器" },
          { href: "/connect/services", label: "服務" },
          { href: "/connect/network", label: "網路" },
          { href: "/connect/requests", label: "存取請求" },
        ],
      },
      { path: "/nas", label: "NAS", short: "NAS", icon: HardDrive },
    ],
  },
  {
    title: "帳號",
    items: [
      {
        path: "/account",
        label: "個人設定",
        ownNav: true,
        short: "個人",
        icon: UserRound,
        tabHolds: ["/security"],
        children: [
          { href: "/account", label: "個人資料" },
          { href: "/account/notifications", label: "通知設定" },
        ],
      },
      {
        path: "/security",
        label: "帳號安全",
        ownNav: true,
        short: "安全",
        icon: Shield,
        children: [
          { href: "/security", label: "概覽" },
          { href: "/security/passkeys", label: "Passkey" },
          { href: "/security/authenticator", label: "驗證器" },
          { href: "/security/linked", label: "連結帳號" },
          { href: "/security/sessions", label: "登入裝置" },
          { href: "/security/tokens", label: "權杖" },
          { href: "/security/apps", label: "授權的應用" },
        ],
      },
    ],
  },
  {
    title: "支援",
    items: [
      {
        path: "/cli",
        label: "hsulab-cli",
        ownNav: true,
        short: "CLI",
        icon: SquareTerminal,
        children: [
          { href: "/cli", label: "安裝與登入" },
          { href: "/cli/devices", label: "裝置" },
        ],
      },
      { path: "/status", label: "服務狀態", short: "狀態", icon: Activity },
      docsNode,
    ],
  },
];

const consoleTree: NavGroup[] = [
  {
    items: [
      { path: "/admin", label: "總覽", short: "總覽", icon: Gauge },
      // Shared with 我的工作區: the launcher stays one click away while administering.
      { path: "/", label: "應用", short: "應用", icon: LayoutGrid },
      { path: "/admin/users", label: "成員", short: "成員", icon: UsersRound },
    ],
  },
  {
    title: "服務",
    items: [
      {
        path: "/admin/apps",
        label: "應用目錄",
        short: "目錄",
        icon: AppWindow,
      },
      {
        path: "/admin/connect",
        label: "HsuLab Connect",
        ownNav: true,
        short: "Connect",
        icon: Cable,
        connect: true,
      },
    ],
  },
  {
    title: "資料",
    items: [
      { path: "/admin/mailboxes", label: "信箱管理", short: "信箱", icon: Inbox },
      { path: "/admin/nas", label: "NAS 帳號", short: "NAS", icon: HardDrive },
    ],
  },
  {
    title: "維運",
    items: [
      { path: "/admin/tokens", label: "權杖", short: "權杖", icon: Bot },
      { path: "/admin/sync", label: "同步中心", short: "同步", icon: RefreshCcw },
      { path: "/admin/audit", label: "稽核紀錄", short: "稽核", icon: ClipboardList },
      { path: "/admin/notifications", label: "通知紀錄", short: "通知", icon: BellRing },
      { path: "/admin/system", label: "系統設定", short: "系統", icon: Settings2 },
      { path: "/status", label: "服務狀態", short: "狀態", icon: Activity },
      docsNode,
    ],
  },
];

export type NavOptions = {
  roles: readonly string[];
  connect: "unknown" | "up" | "down";
};

/** The sidebar of one context, as this person may see it. */
export function navTree(context: ConsoleContext, options: NavOptions): NavGroup[] {
  const tree = context === "console" ? consoleTree : workspaceTree;
  return tree
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          canOpenRoute(item.path, options.roles) && (!item.connect || options.connect === "up"),
      ),
    }))
    .filter((group) => group.items.length > 0);
}

const isAt = (pathname: string, href: string) =>
  pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));

/** Whether a phone tab is the current one: its product's pages, or a section it stands for. */
export function tabHolds(node: NavNode, route: RoutePath): boolean {
  return holds(node, route) || (node.tabHolds ?? []).some((section) => isAt(route, section));
}

/**
 * The phone's back link when the page names no parent itself (its header's breadcrumbs, else
 * the shell's trail, `parentOf`): a section a phone tab stands for goes back to that tab (帳號安全
 * to 個人), and a page below its route (an item, even one that failed to load) to the route.
 */
export function fallbackParent(
  groups: NavGroup[],
  route: RoutePath,
  pathname: string,
): Crumb | undefined {
  const holder = groups
    .flatMap((group) => group.items)
    .find((item) => item.tabHolds?.includes(route));
  if (holder && pathname === route) return { label: holder.label, href: holder.path };
  if (pathname !== route && isAt(pathname, route)) return { label: routeLabel(route), href: route };
  return undefined;
}

/** The child whose href matches the path best (the longest one), if any. */
export function activeChild(node: NavNode, pathname: string): NavChild | undefined {
  return (node.children ?? [])
    .filter((child) => isAt(pathname, child.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

/** Whether a product holds the page: its own path, or one of its (non-alias) children. */
export function holds(node: NavNode, route: RoutePath): boolean {
  return (
    node.path === route ||
    (node.children ?? []).some((child) => !child.alias && child.href === route) ||
    (node.pages ?? []).includes(route)
  );
}

/** The product in a context's tree that holds a page. */
export function productOf(context: ConsoleContext, route: RoutePath): NavNode | undefined {
  const tree = context === "console" ? consoleTree : workspaceTree;
  return tree.flatMap((group) => group.items).find((node) => holds(node, route));
}

/**
 * Pages everyone uses (the launcher at /, 服務狀態): in both sidebars, and opening one keeps
 * the context one is in rather than switching (2026-12-02).
 */
const sharedRoutes = new Set<RoutePath>(["/", "/status", "/docs"]);

/** The context a page belongs to; shared pages stay in the one remembered. */
export function contextOf(route: RoutePath, remembered: ConsoleContext): ConsoleContext {
  if (sharedRoutes.has(route)) return remembered;
  return isConsoleRoute(route) ? "console" : "workspace";
}

export type Crumb = { label: string; href: string };

/**
 * Breadcrumbs for a page at the shell's level: context › product › child. Pages with their
 * own sub-pages (Connect's machines, a route) add theirs after these.
 */
export function trailFor(route: RoutePath, context: ConsoleContext): Crumb[] {
  const root: Crumb = { label: contextLabel[context], href: contextHome[context] };
  if (route === contextHome[context]) return [root];
  const product = productOf(context, route);
  if (!product) return [root, { label: routeLabel(route), href: route }];
  const trail = [root, { label: product.label, href: product.path }];
  if (product.path !== route) {
    const child = product.children?.find((item) => item.href === route);
    trail.push({ label: child?.label ?? routeLabel(route), href: route });
  }
  return trail;
}

/** Same page in the other context (list level), from the spec's pairs. */
const equivalents: [workspace: string, console: string][] = [
  ["/connect", "/admin/connect"],
  ["/services/apps", "/admin/apps"],
  ["/security/tokens", "/admin/tokens"],
  ["/nas", "/admin/nas"],
  ["/status", "/status"],
];

/** Where switching context leads: the equivalent page when there is one, else the overview. */
export function switchTarget(pathname: string, to: ConsoleContext): string {
  for (const [workspace, admin] of equivalents) {
    const [from, target] = to === "console" ? [workspace, admin] : [admin, workspace];
    if (isAt(pathname, from)) return target;
  }
  return contextHome[to];
}

const CONTEXT_KEY = "hsulab:context";

export function rememberedContext(): ConsoleContext {
  try {
    return localStorage.getItem(CONTEXT_KEY) === "console" ? "console" : "workspace";
  } catch {
    return "workspace";
  }
}

export function rememberContext(context: ConsoleContext): void {
  try {
    localStorage.setItem(CONTEXT_KEY, context);
  } catch {
    // Blocked storage: the context still follows the URL.
  }
}

/** Every page a context lists, flattened (children included), for the command palette. */
export function pagesOf(
  groups: NavGroup[],
): { label: string; href: string; parent?: string; external?: boolean }[] {
  return groups.flatMap((group) =>
    group.items.flatMap((node) => [
      node.external
        ? { label: node.label, href: node.external, external: true }
        : { label: node.label, href: node.path },
      ...(node.children ?? [])
        .filter((child) => child.href !== node.path)
        .map((child) => ({ label: child.label, href: child.href, parent: node.label })),
    ]),
  );
}
