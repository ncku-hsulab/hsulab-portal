import { describe, expect, test } from "bun:test";
import {
  activeChild,
  contextOf,
  navTree,
  pagesOf,
  productOf,
  switchTarget,
  tabHolds,
  trailFor,
} from "../src/app/navigation";
import { searchPalette, type PaletteItem } from "../src/app/palette";
import { moveItem, tabBarUpdate, tabNodes } from "../src/app/tab-bar";
import {
  canOpenRoute,
  canUseServices,
  isConsoleRoute,
  redirectFor,
  withQuery,
  sectionOf,
  routeOf,
  type RoutePath,
} from "../src/app/routes";
import { readListQuery, writeListQuery } from "../src/hooks/use-list-query";

const member = ["member"];
const admin = ["member", "admin"];
const all = (context: "workspace" | "console", roles: string[], connect = "up" as const) =>
  navTree(context, { roles, connect }).flatMap((group) => group.items.map((item) => item.path));

describe("permission gating", () => {
  test("members never open console pages; admins open everything", () => {
    const console: RoutePath[] = [
      "/admin",
      "/admin/users",
      "/admin/apps",
      "/admin/connect",
      "/admin/tokens",
      "/admin/system",
    ];
    for (const route of console) {
      expect(isConsoleRoute(route)).toBe(true);
      expect(canOpenRoute(route, member)).toBe(false);
      expect(canOpenRoute(route, ["website:admin"])).toBe(false);
      expect(canOpenRoute(route, admin)).toBe(true);
    }
  });

  test("實驗室服務 and 服務狀態 need the member role; personal pages do not", () => {
    expect(canUseServices(member)).toBe(true);
    expect(canUseServices(["website:member"])).toBe(false);
    for (const route of ["/services/apps", "/connect", "/status"] as const) {
      expect(canOpenRoute(route, member)).toBe(true);
      expect(canOpenRoute(route, ["website:editor"])).toBe(false);
    }
    for (const route of ["/", "/account", "/security"] as const)
      expect(canOpenRoute(route, [])).toBe(true);
  });

  test("a member's sidebar has no console entries and no switcher context", () => {
    expect(all("workspace", member).some(isConsoleRoute)).toBe(false);
    expect(all("console", member).some(isConsoleRoute)).toBe(false);
    expect(all("console", admin)).toContain("/admin/users");
  });
});

describe("routes and redirects", () => {
  test("sub-pages belong to their section; unknown paths open the overview", () => {
    expect(routeOf("/services/apps/a/x")).toBe("/services/apps");
    // 應用路由 is no page of its own any more (its paths redirect first).
    expect(routeOf("/services/routes")).toBe("/");
    expect(routeOf("/admin/connect/m/gpu1/ssh")).toBe("/admin/connect");
    expect(routeOf("/admin")).toBe("/admin");
    expect(routeOf("/nowhere")).toBe("/");
  });

  test("the old 簽名裝置 paths: released CLIs' link pages keep working, the rest is Passkey", () => {
    expect(redirectFor("/security/signing/link/K7QM-3XPD", member)).toBe(
      "/security/devices/link/K7QM-3XPD",
    );
    expect(redirectFor("/security/signing/link", member)).toBe("/security/devices/link");
    expect(redirectFor("/security/signing", admin)).toBe("/security/passkeys");
    expect(routeOf("/security/devices/link/K7QM-3XPD")).toBe("/security/devices");
  });

  test("NAS and 授權的應用 left 個人設定 (2026-12-25): links in old notifications still open", () => {
    expect(redirectFor("/account/nas", member)).toBe("/nas");
    expect(redirectFor("/account/nas/folders/home", member)).toBe("/nas/folders/home");
    expect(redirectFor("/account/apps", member)).toBe("/security/apps");
    expect(redirectFor("/account/notifications", member)).toBeNull();
    expect(routeOf("/nas/folders/home")).toBe("/nas");
    expect(switchTarget("/nas/password", "console")).toBe("/admin/nas");
  });

  test("members' old 應用目錄 paths move to 實驗室服務, sub-path kept", () => {
    expect(redirectFor("/admin/apps", member)).toBe("/services/apps");
    expect(redirectFor("/admin/apps/a/123/sso", member)).toBe("/services/apps/a/123/sso");
    expect(redirectFor("/admin/users", member)).toBeNull();
  });

  test("應用路由 is gone (2026-12-04): its paths open the app pages", () => {
    // The list: the app list filtered to 自架服務, in the context one is allowed.
    expect(redirectFor("/services/routes", member)).toBe("/services/apps?kind=route");
    expect(redirectFor("/admin/routes", admin)).toBe("/admin/apps?kind=route");
    expect(redirectFor("/admin/routes", member)).toBe("/services/apps?kind=route");
    // A route's pages are its app's pages; 新增 is 新增自架服務; 網段 is 系統設定's.
    expect(redirectFor("/services/routes/a/123/access", member)).toBe(
      "/services/apps/a/123/access",
    );
    expect(redirectFor("/admin/routes/a/123", admin)).toBe("/admin/apps/a/123");
    expect(redirectFor("/admin/routes/new", member)).toBe("/services/apps/new/route");
    expect(redirectFor("/admin/routes/networks", admin)).toBe("/admin/system/networks");
    // The old query is kept; the target's own wins.
    expect(withQuery("/services/apps?kind=route", "q=jupyter&kind=sso")).toBe(
      "/services/apps?q=jupyter&kind=route",
    );
    expect(withQuery("/services/apps", "")).toBe("/services/apps");
  });

  test("the launcher is the home page; /apps is its old address", () => {
    expect(redirectFor("/apps", member)).toBe("/");
    expect(redirectFor("/apps", admin)).toBe("/");
    expect(routeOf("/")).toBe("/");
    expect(all("workspace", member)[0]).toBe("/");
    expect(all("console", admin)).toContain("/");
  });

  test("phone tab bar: 個人 · 應用 · 信箱 · Connect by default, filled when one is missing", () => {
    const bar = (connect: "up" | "down", chosen?: string[], roles = member) => {
      const nodes = navTree("workspace", { roles, connect }).flatMap((group) => group.items);
      return tabNodes("workspace", chosen, nodes).map((node) => node.path);
    };
    expect(bar("up")).toEqual(["/account", "/", "/mailbox", "/connect"]);
    // Connect not answering: the next page in the default order takes its place.
    expect(bar("down")).toEqual(["/account", "/", "/mailbox", "/announcements"]);
    // The person's own order wins; a page that cannot show is replaced, never left empty.
    expect(bar("up", ["/docs", "/connect", "/", "/status"])).toEqual([
      "/docs",
      "/connect",
      "/",
      "/status",
    ]);
    expect(bar("down", ["/docs", "/connect", "/", "/status"])).toEqual([
      "/docs",
      "/",
      "/status",
      "/account",
    ]);
    // 帳號安全 is part of 個人, never a tab of its own, even if asked for.
    expect(bar("up", ["/security", "/docs", "/", "/status"])).not.toContain("/security");
    // The console's default.
    const console = navTree("console", { roles: admin, connect: "up" }).flatMap((g) => g.items);
    expect(tabNodes("console", [], console).map((node) => node.path)).toEqual([
      "/admin",
      "/admin/users",
      "/admin/apps",
      "/admin/connect",
    ]);
  });

  test("個人 stays selected on 帳號安全's pages", () => {
    const nodes = navTree("workspace", { roles: member, connect: "up" }).flatMap((g) => g.items);
    const personal = nodes.find((node) => node.path === "/account")!;
    expect(tabHolds(personal, "/security/passkeys")).toBe(true);
    expect(tabHolds(personal, "/account/notifications")).toBe(true);
    expect(tabHolds(personal, "/nas")).toBe(false);
    expect(tabHolds(personal, "/cli")).toBe(false);
  });

  test("tab bar edits: moves, and the request keeps only the context's tab IDs, in order", () => {
    expect(moveItem(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveItem(["a", "b"], 0, 5)).toEqual(["a", "b"]);
    expect(tabBarUpdate("workspace", ["/docs", "/admin", "/", "/account"])).toEqual({
      context: "workspace",
      tabs: ["/docs", "/", "/account"],
    });
    expect(tabBarUpdate("console", [])).toEqual({ context: "console", tabs: [] });
  });

  test("Connect's old 全部 tab moves to the console (members: their own machines)", () => {
    expect(redirectFor("/connect/all", admin)).toBe("/admin/connect");
    expect(redirectFor("/connect/all", member)).toBe("/connect");
    expect(redirectFor("/connect/allison", admin)).toBeNull();
  });
});

describe("contexts", () => {
  test("console pages are the console; shared pages stay in the remembered one", () => {
    expect(contextOf("/admin/connect", "workspace")).toBe("console");
    expect(contextOf("/connect", "console")).toBe("workspace");
    expect(contextOf("/status", "console")).toBe("console");
    expect(contextOf("/status", "workspace")).toBe("workspace");
    expect(contextOf("/docs", "console")).toBe("console");
    // The launcher at / is shared: an admin keeps the console's sidebar on it.
    expect(contextOf("/", "console")).toBe("console");
    expect(contextOf("/", "workspace")).toBe("workspace");
  });

  test("switching keeps the equivalent page, else lands on the overview", () => {
    expect(switchTarget("/connect", "console")).toBe("/admin/connect");
    expect(switchTarget("/connect/services", "console")).toBe("/admin/connect");
    expect(switchTarget("/admin/connect/m/gpu1", "workspace")).toBe("/connect");
    expect(switchTarget("/services/apps/a/1", "console")).toBe("/admin/apps");
    expect(switchTarget("/admin/apps/a/1", "workspace")).toBe("/services/apps");
    expect(switchTarget("/status", "console")).toBe("/status");
    expect(switchTarget("/mailbox", "console")).toBe("/admin");
    expect(switchTarget("/admin/users", "workspace")).toBe("/");
    expect(switchTarget("/", "console")).toBe("/admin");
  });
});

describe("hierarchy", () => {
  test("breadcrumbs: context › product › child", () => {
    expect(trailFor("/", "workspace").map((crumb) => crumb.label)).toEqual(["我的工作區"]);
    expect(trailFor("/security/passkeys", "workspace").map((crumb) => crumb.label)).toEqual([
      "我的工作區",
      "帳號安全",
      "Passkey",
    ]);
    expect(trailFor("/admin/audit", "console").map((crumb) => crumb.href)).toEqual([
      "/admin",
      "/admin/audit",
    ]);
  });

  test("核准新電腦 belongs to 帳號安全; Connect's tabs are its own", () => {
    // A full-screen ceremony with no nav entry of its own; it opens inside 帳號安全.
    expect(sectionOf("/security/devices")).toBe("/security");
    const connect = productOf("workspace", "/connect")!;
    expect(activeChild(connect, "/connect/m/gpu1")?.label).toBe("機器");
    expect(activeChild(connect, "/connect/services")?.label).toBe("服務");
    expect(activeChild(connect, "/connect/requests/abc")?.label).toBe("存取請求");
  });
});

describe("command palette", () => {
  const pages: PaletteItem[] = pagesOf(navTree("workspace", { roles: admin, connect: "up" })).map(
    (page) => ({
      id: page.href,
      group: "頁面",
      label: page.label,
      hint: page.parent,
      href: page.href,
    }),
  );
  const items: PaletteItem[] = [
    ...pages,
    { id: "a", group: "動作", label: "加入機器", href: "/connect/add", keywords: "machine" },
    { id: "m1", group: "機器", label: "gpu1", hint: "線上", href: "/connect/m/gpu1" },
    { id: "m2", group: "機器", label: "lin-mbp", href: "/connect/m/lin-mbp", keywords: "macbook" },
    { id: "x", group: "應用", label: "Jupyter", href: "https://x", external: true },
  ];

  test("no query: actions and pages only", () => {
    const groups = new Set(searchPalette(items, "").map((item) => item.group));
    expect(groups).toEqual(new Set(["動作", "頁面"]));
  });

  test("ranks whole and prefix matches first, and searches keywords", () => {
    expect(searchPalette(items, "gpu")[0]?.label).toBe("gpu1");
    expect(searchPalette(items, "macbook").map((item) => item.label)).toEqual(["lin-mbp"]);
    expect(searchPalette(items, "passkey")[0]?.href).toBe("/security/passkeys");
    expect(searchPalette(items, "zzz")).toEqual([]);
  });

  test("every word must match", () => {
    expect(searchPalette(items, "gpu 線上").map((item) => item.label)).toEqual(["gpu1"]);
    expect(searchPalette(items, "gpu 離線")).toEqual([]);
  });
});

describe("list query in the URL", () => {
  const defaults = { q: "", state: "all", sort: "name" };
  test("reads known keys and drops defaults when writing", () => {
    expect(readListQuery("?q=gpu&state=online&other=1", defaults)).toEqual({
      q: "gpu",
      state: "online",
      sort: "name",
    });
    expect(writeListQuery("?other=1", { q: "gpu", state: "all", sort: "seen" }, defaults)).toBe(
      "?other=1&q=gpu&sort=seen",
    );
    expect(writeListQuery("?q=gpu", { q: "", state: "all", sort: "name" }, defaults)).toBe("");
  });
});

test("CLI installation lives under support while Connect stays with lab services", () => {
  const groups = navTree("workspace", { roles: ["member"], connect: "up" });
  const group = (path: string) =>
    groups.find((g) => g.items.some((item) => item.path === path))?.title;
  expect(group("/cli")).toBe("支援");
  expect(group("/connect")).toBe("實驗室服務");
});
