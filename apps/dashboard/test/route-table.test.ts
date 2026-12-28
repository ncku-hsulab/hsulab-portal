import { nameRoute } from "@ncku-hsulab/ui/navigation/route-chrome";
import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { routeEntries, routeTable, routeTrail } from "../src/app/route-table";
import { routeLabel, type RoutePath } from "../src/app/routes";
import { trailFor } from "../src/app/navigation";

/*
 * Route-driven chrome (docs/UI-PATTERNS.md §5): every page is in the route table with a title
 * and a way up, and no page writes its own breadcrumbs or back link.
 */

const routes = Object.keys(
  Object.fromEntries(
    (
      [
        "/",
        "/status",
        "/cli",
        "/cli/devices",
        "/mailbox",
        "/announcements",
        "/account",
        "/nas",
        "/account/notifications",
        "/security/apps",
        "/notifications",
        "/security",
        "/security/passkeys",
        "/security/authenticator",
        "/security/linked",
        "/security/sessions",
        "/security/cli-sessions",
        "/security/tokens",
        "/security/devices",
        "/services/apps",
        "/admin",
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
    ).map((route) => [route, routeLabel(route)]),
  ),
) as RoutePath[];

const sample = (pattern: string) =>
  pattern.replace(/:(\w+)/g, (_, name: string) =>
    name === "id" || name === "cid" || name === "key"
      ? "0b6f3a52-6a0e-4c7e-9d11-5d1c2b7e8f10"
      : `sample-${name}`,
  );

test("every shell route is in the table, under the same parents as the navigation", () => {
  for (const route of routes) {
    expect(routeTable.match(route), route).not.toBeNull();
    const context = route.startsWith("/admin") ? "console" : "workspace";
    const fromTable = routeTrail(route, context).map((crumb) => crumb.href);
    const fromNavigation = trailFor(route, context).map((crumb) => crumb.href);
    // CLI 登入 and 核准新電腦 are pages of 帳號安全 (its section renders them), not in the sidebar.
    const expected =
      route === "/security/cli-sessions" || route === "/security/devices"
        ? ["/", "/security", route]
        : fromNavigation;
    expect(fromTable, route).toEqual(expected);
  }
});

test("every page has a title and a trail from its context down to itself", () => {
  for (const entry of routeEntries) {
    const path = sample(entry.path);
    const match = routeTable.match(path);
    expect(match?.entry, entry.path).toBe(entry);
    for (const context of ["workspace", "console"] as const) {
      const trail = routeTrail(path, context);
      // A tab shown is its parent's page (the tab selected below its header).
      if (!entry.tab) expect(trail.at(-1)?.href, entry.path).toBe(path);
      expect(trail[0]?.href, entry.path).toBe(context === "console" ? "/admin" : "/");
      for (const crumb of trail) {
        expect(crumb.label.trim().length, `${entry.path} › ${crumb.href}`).toBeGreaterThan(0);
        expect(routeTable.match(crumb.href), `${entry.path} › ${crumb.href}`).not.toBeNull();
      }
      // Below the context's home, every page has a way back (its parent).
      if (path !== "/" && path !== "/admin")
        expect(trail.length, entry.path).toBeGreaterThanOrEqual(2);
    }
  }
});

test("a machine's page below a tab goes back through the tab", () => {
  expect(routeTrail("/connect/m/gpu-lab/settings/handover", "workspace")).toEqual([
    { label: "我的工作區", href: "/" },
    { label: "HsuLab Connect", href: "/connect" },
    { label: "gpu-lab", href: "/connect/m/gpu-lab" },
    { label: "設定", href: "/connect/m/gpu-lab/settings" },
    { label: "移交", href: "/connect/m/gpu-lab/settings/handover" },
  ]);
});

/** Every source file under src/features. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

test("no page writes its own breadcrumbs or back link", () => {
  const offenders = sources(join(import.meta.dir, "../src/features")).filter((path) =>
    /\b(breadcrumbs|crumbs)=\{/.test(readFileSync(path, "utf8")),
  );
  expect(offenders).toEqual([]);
});

test("no page draws its own ‹ back", () => {
  // The terminal is its own document (outside the table); the help dialog pages a carousel.
  const allowed = ["terminal/header.tsx", "app-kinds/help-dialog.tsx"];
  const offenders = sources(join(import.meta.dir, "../src/features")).filter(
    (path) =>
      !allowed.some((name) => path.endsWith(name)) &&
      /\bChevronLeft\b|\bBackLink\b/.test(readFileSync(path, "utf8")) &&
      !path.includes("/auth/"),
  );
  expect(offenders).toEqual([]);
});

test("a named WAF list cannot replace the tab title", () => {
  nameRoute("/status/waf?panel=list", "全部事件");
  expect(routeTrail("/status/waf", "workspace", "panel=list").slice(-2)).toEqual([
    { label: "WAF", href: "/status/waf" },
    { label: "全部事件", href: "/status/waf?panel=list" },
  ]);
});

test("WAF request links return to the exact filter before the group and tab", () => {
  const filter = "site=hsulab.net&rule=930130";
  const query = filter + "&event=710204ab-a431-41e5-9627-be0a00001234";
  expect(routeTrail("/status/waf", "workspace", query).slice(-4)).toEqual([
    { label: "WAF", href: "/status/waf" },
    { label: "目標服務", href: "/status/waf?group=site" },
    { label: "事件列表", href: "/status/waf?" + filter },
    { label: "請求明細", href: "/status/waf?" + query },
  ]);
});
