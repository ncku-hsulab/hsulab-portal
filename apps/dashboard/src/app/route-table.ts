import {
  createRouteTable,
  withOwnTitle,
  type RouteEntry,
  type RouteParams,
} from "@ncku-hsulab/ui/navigation/route-chrome";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { mailboxTabLabel } from "@/features/mailbox-admin/lib/views";
import { userSectionLabel, userTabLabel } from "@/features/users/lib/views";
import { machinePageLabels } from "@/features/connect/views";
import { entryTabLabels } from "@/features/catalog/views";
import { serviceTabs, statusTabs, wafPage, viewPath } from "@/features/operations/status/view-path";
import { contextHome, contextLabel, type ConsoleContext } from "./navigation";
import { routeLabel, type RoutePath } from "./routes";

/*
 * The route table (docs/UI-PATTERNS.md §5): every page of the dashboard, its title and its
 * parent. Breadcrumbs, ‹ back on phones and in panes, and the document title all come from here
 * (`routeTrail`); pages never write crumbs or a back link by hand. A header names its own URL
 * with its title (a machine's name), which the pages below it then show; a page whose place
 * depends on its data (a machine shared with you) names its parent the same way.
 *
 * `parent` left out: the nearest shorter URL that is a page. `null`: the top of a trail, under
 * whichever context (我的工作區 or 管理主控台) one is in.
 */

const p = (params: RouteParams, key: string) => decodeURIComponent(params[key] ?? "");

/** The shell's own pages: their names from routes.ts. */
const shell: RouteEntry[] = (
  [
    "/status",
    "/cli",
    "/cli/devices",
    "/mailbox",
    "/announcements",
    "/account",
    "/account/notifications",
    "/nas",
    "/security",
    "/security/passkeys",
    "/security/authenticator",
    "/security/linked",
    "/security/sessions",
    "/security/cli-sessions",
    "/security/tokens",
    "/security/apps",
    "/security/devices",
    "/services/apps",
    "/admin/users",
    "/admin/apps",
    "/admin/connect",
    "/admin/mailboxes",
    "/admin/system",
    "/admin/nas",
    "/admin/tokens",
    "/admin/sync",
    "/admin/audit",
    "/admin/notifications",
    "/docs",
    "/connect",
  ] satisfies RoutePath[]
).map((path) => ({
  path,
  title: routeLabel(path),
  // Pages everyone uses sit under whichever context one is in.
  ...(path === "/status" || path === "/docs" ? { parent: null } : {}),
}));

/** A machine's pages, under 我的工作區 › HsuLab Connect or 管理主控台 › HsuLab Connect. */
function machinePages(base: "/connect" | "/admin/connect"): RouteEntry[] {
  const m = `${base}/m/:name`;
  return [
    { path: m, title: (params) => p(params, "name"), parent: base },
    { path: `${m}/services`, title: machinePageLabels.services, tab: true },
    { path: `${m}/services/:service`, title: (params) => p(params, "service") },
    { path: `${m}/access`, title: machinePageLabels.access, tab: true },
    { path: `${m}/access/history`, title: machinePageLabels.history },
    { path: `${m}/access/admins`, title: machinePageLabels.admins },
    { path: `${m}/access/:cid`, title: machinePageLabels.person },
    { path: `${m}/ssh`, title: machinePageLabels.ssh, tab: true },
    { path: `${m}/ssh/people`, title: machinePageLabels.people },
    { path: `${m}/accounts/confirm/:cid`, title: machinePageLabels.confirm, parent: `${m}/ssh` },
    { path: `${m}/activity`, title: machinePageLabels.activity, tab: true },
    { path: `${m}/settings`, title: machinePageLabels.settings, tab: true },
    { path: `${m}/settings/handover`, title: machinePageLabels.handover },
  ];
}

/** 我的應用 and 應用目錄: an entry's tabs and the pages below them. */
function catalogPages(base: "/services/apps" | "/admin/apps"): RouteEntry[] {
  const a = `${base}/a/:id`;
  return [
    { path: `${base}/new`, title: "新增" },
    { path: `${base}/new/:kind`, title: "新增" },
    // An entry's name comes from its header; until then, the kind of page.
    { path: a, title: "應用", parent: base },
    ...Object.entries(entryTabLabels)
      .filter(([tab]) => tab !== "overview")
      .map(([tab, title]) => ({ path: `${a}/${tab}`, title, tab: true })),
    ...(["basics", "icon", "listing", "maintenance"] as const).map((section) => ({
      path: `${a}/${section}`,
      title: "設定",
      parent: `${a}/settings`,
    })),
    { path: `${a}/visibility`, title: "誰看得到", parent: `${a}/access` },
    { path: `${a}/sso/edit`, title: "登入設定", parent: `${a}/sso` },
    { path: `${a}/sso/access`, title: "誰能登入", parent: `${a}/access` },
    { path: `${a}/sso/new`, title: "新增單一登入", parent: `${a}/access` },
    { path: `${a}/access/:page`, title: "存取" },
    { path: `${a}/access/patterns`, title: "可以登入的信箱", parent: `${a}/access/externals` },
    { path: `${a}/access/guests`, title: "訪客名單", parent: `${a}/access/externals` },
    { path: `${a}/access/requests`, title: "申請", parent: `${a}/access/externals` },
    { path: `${a}/access/sign-in`, title: "登入頁與期限", parent: `${a}/access/externals` },
    { path: `${a}/access/guest/:key`, title: "訪客", parent: `${a}/access/guests` },
  ];
}

/** 權杖 (yours, or the console's service tokens). */
function tokenPages(base: "/security/tokens" | "/admin/tokens"): RouteEntry[] {
  return [
    { path: `${base}/new`, title: base === "/admin/tokens" ? "建立服務權杖" : "新增權杖" },
    { path: `${base}/new/route`, title: "建立路由存取權杖" },
    { path: `${base}/new/done`, title: "權杖已建立", parent: base },
    { path: `${base}/new/api`, title: "新 API 權杖" },
    { path: `${base}/new/api/done`, title: "權杖已建立", parent: base },
    { path: `${base}/a/:id`, title: "API 權杖", parent: base },
    { path: `${base}/a/:id/new`, title: "新權杖", parent: base },
    { path: `${base}/t/:id`, title: "權杖", parent: base },
    { path: `${base}/t/:id/activity`, title: "活動", tab: true },
    { path: `${base}/t/:id/new`, title: "新權杖", parent: base },
  ];
}

export const routeEntries: RouteEntry[] = [
  { path: "/", title: contextLabel.workspace, parent: null },
  { path: "/admin", title: contextLabel.console, parent: null },
  ...shell,
  // 收件匣 holds 信件 and 通知.
  { path: "/notifications", title: routeLabel("/notifications"), parent: "/mailbox" },
  { path: "/notifications/n/:id", title: "通知" },
  { path: "/mailbox/m/:id", title: "信件", parent: "/mailbox" },
  { path: "/announcements/new", title: "新增公告" },
  { path: "/announcements/a/:id", title: "公告", parent: "/announcements" },
  { path: "/announcements/a/:id/edit", title: "編輯" },
  { path: "/nas/password", title: "NAS 密碼" },
  // The table has decoded the name already; `p` would decode a % in it again.
  { path: "/nas/folders/:name", title: (params) => params.name ?? "" },
  { path: "/account/notifications/history", title: "紀錄" },
  { path: "/security/passkeys/:id", title: "Passkey" },
  { path: "/security/passkeys/:id/name", title: "名稱" },
  { path: "/security/sessions/all", title: "全部登入裝置" },
  { path: "/security/devices/link", title: "核准新電腦" },
  { path: "/security/devices/link/:code", title: "核准新電腦" },
  ...tokenPages("/security/tokens"),
  ...tokenPages("/admin/tokens"),
  ...catalogPages("/services/apps"),
  ...catalogPages("/admin/apps"),
  { path: "/connect/network", title: "網路" },
  { path: "/admin/connect/network", title: "網路" },
  { path: "/admin/connect/check", title: "檢查存取" },
  { path: "/connect/services", title: "服務" },
  { path: "/connect/add", title: "加入機器" },
  { path: "/connect/enroll", title: "加入機器" },
  { path: "/connect/requests", title: "存取請求" },
  { path: "/connect/requests/sent", title: "已送出", parent: "/connect/requests" },
  { path: "/connect/requests/:id", title: "存取請求" },
  { path: "/connect/approve/:id", title: "核准簽署", parent: "/connect" },
  ...machinePages("/connect"),
  ...machinePages("/admin/connect"),
  ...statusTabs
    .filter((tab) => tab.path !== "/status")
    .map((tab) => ({ path: tab.path, title: tab.label })),
  { path: "/status/:service", title: (params) => p(params, "service") },
  ...serviceTabs
    .filter((tab) => tab.value !== "overview")
    .map((tab) => ({ path: `/status/:service/${tab.value}`, title: tab.label, tab: true })),
  { path: "/admin/users/new", title: "新增成員" },
  { path: "/admin/users/u/:id", title: "成員", parent: "/admin/users" },
  ...Object.entries(userTabLabel)
    .filter(([tab]) => tab !== "overview")
    .map(([tab, title]) => ({ path: `/admin/users/u/:id/${tab}`, title, tab: true })),
  ...Object.entries(userSectionLabel).map(([section, title]) => ({
    path: `/admin/users/u/:id/${section}`,
    title,
    // 重設驗證器 sits under 登入與安全; the rest under 概覽 (the member).
    parent: section === "mfa" ? "/admin/users/u/:id/security" : "/admin/users/u/:id",
  })),
  { path: "/admin/mailboxes/new", title: "新增信箱" },
  { path: "/admin/mailboxes/m/:id", title: "信箱", parent: "/admin/mailboxes" },
  ...Object.entries(mailboxTabLabel)
    .filter(([tab]) => tab !== "overview")
    .map(([tab, title]) => ({ path: `/admin/mailboxes/m/:id/${tab}`, title, tab: true })),
  { path: "/admin/nas/settings", title: "設定" },
  { path: "/admin/nas/sso", title: "單一登入" },
  { path: "/admin/nas/sso/edit", title: "編輯" },
  { path: "/admin/nas/:id", title: "帳號" },
  { path: "/admin/system/networks", title: "網段" },
  { path: "/admin/system/sign-in", title: "登入防護" },
  { path: "/admin/system/roles", title: "角色" },
  { path: "/admin/system/roles/:id", title: "角色" },
];

export const routeTable = createRouteTable(routeEntries);

/**
 * The trail of the page at `pathname`, from the context it is in (我的工作區 or 管理主控台) down
 * to the page itself. A path the table does not know ends at its context.
 */
export function routeTrail(pathname: string, context: ConsoleContext, search = ""): Crumb[] {
  const root: Crumb = { label: contextLabel[context], href: contextHome[context] };
  // Grafana deep links use the same path for the WAF tab, filters and request.
  if (pathname === "/status/waf" && search) {
    const { parent, title } = wafPage(search);
    return [
      ...routeTrail(pathname, context, parent),
      { label: title, href: viewPath({ name: "tab", tab: "waf", waf: search }) },
    ];
  }
  // PageHeader registers names by pathname, so a WAF filter can rename its own parent.
  const base = routeTable.trail(pathname);
  const trail = pathname === "/status/waf" ? withOwnTitle(base, "WAF") : base;
  if (trail.length === 0) return [root];
  if (trail[0]!.href === root.href) return trail;
  // The other context's home (應用 at / from the console) is a page here, not a context.
  const other = trail[0]!.href === "/" || trail[0]!.href === "/admin";
  return [
    root,
    other ? { ...trail[0]!, label: routeLabel(trail[0]!.href as RoutePath) } : trail[0]!,
    ...trail.slice(1),
  ];
}
