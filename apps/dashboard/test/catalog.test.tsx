import { afterAll, beforeAll, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AdminApp } from "../src/api/contract";
import { CategoryField } from "../src/components/category-field";
import { DirectoryList, entryRow } from "../src/features/catalog/directory-list";
import {
  catalogEntries,
  inWorkspace,
  entryIdOf,
  filterApps,
  kindFilters,
  kindLabel,
  kindOf,
  directoryDefaults,
  mergeCategories,
  ownerFilters,
} from "../src/features/catalog/model";
import { NewItemChooser } from "../src/features/catalog/new-item";
import {
  catalogDepth,
  catalogPath,
  entryView,
  parentCatalogView,
  parseCatalogView,
  tabOfView,
  viewUnderRoute,
} from "../src/features/catalog/views";
import { tabsOf } from "../src/features/catalog/entry-screen";

// The toolbars read their state from the URL query; a server render has no window.
const hadWindow = "window" in globalThis;
beforeAll(() => {
  if (!hadWindow)
    Object.assign(globalThis, { window: { location: { search: "", pathname: "/" } } });
});
afterAll(() => {
  if (!hadWindow) Reflect.deleteProperty(globalThis, "window");
});

const id = "1d9e6d63-8a03-4d63-806b-97cb745a8b3c";
const routeId = "6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11";
const me = "8b1f9d2e-1c3a-4e5f-9a7b-0c1d2e3f4a5b";
const lab = {
  kind: "role" as const,
  id: "3c2b1a09-8f7e-4d6c-9b5a-1f2e3d4c5b6a",
  key: "admin",
  name: "管理員",
};

function app(overrides: Partial<AdminApp>): AdminApp {
  const category = overrides.category ?? "未分類";
  return {
    section: category === "未分類" ? "uncategorized" : "category",
    id,
    slug: "example",
    name: "Example",
    description: "",
    category: "未分類",
    type: "BOOKMARK",
    url: "https://example.org/",
    managedBy: null,
    enabled: true,
    listed: true,
    requiresNasAccount: false,
    oidcClientId: null,
    roles: ["member"],
    directoryRoles: ["member"],
    sortOrder: 0,
    iconId: null,
    iconPreset: null,
    owner: lab,
    mine: false,
    maintenance: null,
    links: [],
    ssoApplicationId: null,
    routeApplicationId: null,
    linkable: false,
    updatedAt: new Date(0).toISOString(),
    ...overrides,
  };
}

const bookmark = app({ id: "00000000-0000-4000-8000-000000000001", name: "Wiki" });
const oidc = app({
  id: "00000000-0000-4000-8000-000000000002",
  name: "GitLab",
  type: "OIDC",
  category: "研究工具",
  owner: { kind: "person" as const, id: me, name: "我" },
  mine: true,
});
const saml = app({ id: "00000000-0000-4000-8000-000000000003", name: "Moodle", type: "SAML" });
// A route's app is a forward-auth (or, when public, bookmark) entry managed by the route.
const route = app({
  id: "00000000-0000-4000-8000-000000000004",
  name: "Jupyter",
  type: "FORWARD_AUTH",
  managedBy: "app-route",
  url: "https://notebook.apps.hsulab.test/",
  category: "Lab Services",
});
const publicRoute = app({
  id: "00000000-0000-4000-8000-000000000005",
  name: "Status",
  managedBy: "app-route",
});
const nas = app({
  id: "00000000-0000-4000-8000-000000000006",
  name: "NAS",
  type: "OIDC",
  managedBy: "nas",
});
const all = [bookmark, oidc, saml, route, publicRoute, nas];

test("every entry is labelled by what it is, not by its stored app type", () => {
  expect(all.map(kindOf)).toEqual(["bookmark", "sso", "sso", "route", "route", "nas"]);
  expect(all.map(kindLabel)).toEqual([
    "書籤",
    "單一登入 · OIDC",
    "單一登入 · SAML",
    "自架服務",
    "自架服務",
    "NAS",
  ]);
  expect(kindOf(app({ type: "FORWARD_AUTH" }))).toBe("gateway");
});

test("kind filters list only kinds in use; NAS is found under 單一登入", () => {
  expect(kindFilters(all).map((option) => option.label)).toEqual([
    "全部類型",
    "書籤",
    "單一登入",
    "自架服務",
  ]);
  expect(kindFilters([bookmark]).map((option) => option.value)).toEqual(["all", "bookmark"]);
  const names = (query: Partial<typeof directoryDefaults>) =>
    filterApps(all, { ...directoryDefaults, ...query }).map((item) => item.name);
  expect(names({ kind: "sso" })).toEqual(["GitLab", "Moodle", "NAS"]);
  expect(names({ kind: "route" })).toEqual(["Jupyter", "Status"]);
  // Signs in through HsuLab: OIDC/SAML apps and the NAS; bookmarks and plain routes do not.
  expect(names({ sso: "yes" })).toEqual(["GitLab", "Moodle", "NAS"]);
  expect(names({ sso: "no" })).toEqual(["Wiki", "Jupyter", "Status"]);
  // Search matches the name, the address or the category, ignoring case.
  expect(names({ q: "NOTEBOOK" })).toEqual(["Jupyter"]);
  expect(names({ q: "git" })).toEqual(["GitLab"]);
  expect(names({ q: "lab services" })).toEqual(["Jupyter"]);
  expect(names({ q: "wiki", kind: "sso" })).toEqual([]);
  expect(names({ owner: "mine" })).toEqual(["GitLab"]);
  expect(names({ owner: lab.id })).toEqual(["Wiki", "Moodle", "Jupyter", "Status", "NAS"]);
  expect(names({ sort: "name" })).toEqual(["GitLab", "Jupyter", "Moodle", "NAS", "Status", "Wiki"]);
  expect(ownerFilters(all).map((option) => option.label)).toEqual(["全部負責人", "我的", "管理員"]);
});

test("one category list: by name, with 未分類 always offered and last", () => {
  const merged = mergeCategories(["基礎建設", "未分類", "服務"], all);
  expect(merged.at(-1)).toBe("未分類");
  expect(new Set(merged)).toEqual(
    new Set(["基礎建設", "服務", "研究工具", "Lab Services", "未分類"]),
  );
  expect(merged.slice(0, -1)).toEqual(
    merged.slice(0, -1).toSorted((a, b) => a.localeCompare(b, "zh-Hant")),
  );
  expect(mergeCategories([], [])).toEqual(["未分類"]);
});

test("a directory row: kind as a quiet column, the address, and its state", () => {
  const row = entryRow(route, {
    href: "/admin/apps/a/x",
    hideMine: true,
    showOwner: true,
  });
  expect(row.columns?.[0]?.label).toBe("自架服務");
  expect(row.address).toBe("notebook.apps.hsulab.test");
  expect(row.status ?? []).toEqual([]);
  const draft = entryRow(app({ enabled: false, listed: false }), {
    href: "/admin/apps/a/x",
    hideMine: true,
    showOwner: true,
  });
  expect(draft.muted).toBe(true);
  expect(draft.status?.map((state) => state.label)).toEqual(["未啟用"]);
  const markup = renderToStaticMarkup(
    <DirectoryList
      apps={all.map((item) =>
        item.category === "Lab Services"
          ? { ...item, category: "未分類", section: "uncategorized" as const }
          : item,
      )}
      viewer={{ id: me, isAdmin: true, roles: ["admin"] }}
      hrefOf={(appId) => `/admin/apps/a/${appId}`}
      open={() => {}}
      create={() => {}}
    />,
  );
  for (const label of ["書籤", "單一登入", "OIDC", "SAML", "自架服務", "NAS", "搜尋應用"])
    expect(markup).toContain(label);
  expect(markup.replaceAll("<wbr/>", "").replaceAll(/<\/?span>/g, "")).toContain(
    "notebook.apps.hsulab.test",
  );
  // Filters (type, sign-in, owner in the console) and sort open from one 「篩選」 button.
  expect(markup).toContain('aria-label="篩選"');
  const entries = catalogEntries(all);
  expect(kindFilters(entries)[0]?.label).toBe("全部類型");
  expect(ownerFilters(entries).map((option) => option.label)).toContain("全部負責人");
  expect(markup).toContain('data-tour="apps-first"');
  // Routes open the same entry page as everything else, below the directory.
  expect(markup).toContain(`href="/admin/apps/a/${route.id}"`);
  expect(markup).not.toContain("/admin/routes");
  const member = renderToStaticMarkup(
    <DirectoryList
      apps={[
        { ...oidc, owner: { kind: "person", id: me, name: "自己" } },
        { ...bookmark, category: "工具", section: "category" },
      ]}
      viewer={{ id: me, isAdmin: false, roles: ["member"] }}
      hrefOf={(appId) => `/admin/apps/a/${appId}`}
      open={() => {}}
      create={() => {}}
    />,
  );
  expect(member).not.toContain("全部負責人");
  expect(member).toContain("共用應用");
  expect(member).toContain("工具");
  expect(member).toContain("Wiki");
  expect(member).not.toContain("GitLab");
  expect(member.indexOf("我的應用")).toBeGreaterThan(member.indexOf("共用應用"));
});

test("both lists share entry pages, each tab a URL", () => {
  for (const base of ["/admin/apps", "/services/apps"] as const)
    for (const path of [
      base,
      `${base}/a/${id}`,
      `${base}/a/${id}/basics`,
      `${base}/a/${id}/sso`,
      `${base}/a/${id}/sso/edit`,
      `${base}/a/${id}/rules`,
      `${base}/a/${id}/access`,
      `${base}/a/${id}/sync`,
      `${base}/a/${id}/activity`,
      `${base}/a/${id}/settings`,
      `${base}/a/${id}/visibility`,
    ])
      expect(catalogPath(base, parseCatalogView(base, path))).toBe(path);
  for (const path of [
    "/admin/apps/new",
    "/admin/apps/new/bookmark",
    "/admin/apps/new/sso",
    "/admin/apps/new/route",
  ])
    expect(catalogPath("/admin/apps", parseCatalogView("/admin/apps", path))).toBe(path);
  // 網段 lives in 系統設定 now (2026-12-04).
  expect(parseCatalogView("/admin/apps", "/admin/apps/networks")).toEqual({ name: "list" });
  expect(parseCatalogView("/admin/apps", `/admin/apps/r/${routeId}`)).toEqual({ name: "list" });
  expect(parseCatalogView("/admin/apps", "/admin/apps/a/not-an-id")).toEqual({ name: "list" });
  expect(parseCatalogView("/admin/apps", `/admin/apps/a/${id}/nope`)).toEqual(entryView(id));
  expect(parseCatalogView("/admin/apps", `/admin/apps/a/${id}/overview`)).toEqual(entryView(id));
});

test("each page knows its depth, its tab and the way back", () => {
  expect(catalogDepth({ name: "list" })).toBe(0);
  expect(catalogDepth(entryView(id, "rules"))).toBe(1);
  expect(catalogDepth({ name: "section", id, section: "icon" })).toBe(2);
  expect(parentCatalogView("/admin/apps", { name: "section", id, section: "icon" })).toEqual(
    entryView(id, "settings"),
  );
  expect(parentCatalogView("/admin/apps", { name: "section", id, section: "visibility" })).toEqual(
    entryView(id, "access"),
  );
  expect(parentCatalogView("/admin/apps", { name: "new-kind", kind: "sso" })).toEqual({
    name: "new",
  });
  expect(parentCatalogView("/admin/apps", { name: "new-kind", kind: "route" })).toEqual({
    name: "new",
  });
  expect(parentCatalogView("/admin/apps", { name: "list" })).toBeNull();
  // A route's linked sign-in app sits under 存取; an app's own SSO under 登入設定.
  expect(tabOfView(entryView(id, "sso"), true)).toBe("access");
  expect(tabOfView(entryView(id, "sso"), false)).toBe("sso");
  expect(tabOfView({ name: "sso-edit", id }, false)).toBe("sso");
  expect(tabOfView({ name: "section", id, section: "basics" }, false)).toBe("settings");
});

test("an entry's tabs follow its kind and context", () => {
  expect(tabsOf(route, false)).toEqual([
    "overview",
    "rules",
    "access",
    "sync",
    "activity",
    "settings",
  ]);
  expect(tabsOf(oidc, true)).toEqual([
    "overview",
    "sso",
    "routes",
    "access",
    "activity",
    "settings",
  ]);
  // The app audit log is the console's: 我的工作區 has no 活動 for an app.
  expect(tabsOf(oidc, false)).toEqual(["overview", "sso", "routes", "access", "settings"]);
  expect(tabsOf(bookmark, false)).toEqual(["overview", "routes", "access", "settings"]);
  expect(tabsOf(nas, true)).toEqual(["overview", "sso", "access", "activity", "settings"]);
});

test("新增 shows the three kinds, the picture of the chosen one, and why a route cannot be added yet", () => {
  const markup = (blocked: string | null, via: "address" | "machine" = "address") =>
    renderToStaticMarkup(
      <NewItemChooser
        kind="route"
        setKind={() => {}}
        via={via}
        setVia={() => {}}
        routeBlocked={blocked}
        onNext={() => {}}
      />,
    );
  const open = markup(null);
  for (const name of ["書籤", "單一登入", "自架服務"]) expect(open).toContain(name);
  // 自架服務 is chosen first: 直接連線 puts the service inside 實驗室內網 with the 入口.
  expect(open).toContain('data-scene="route-address"');
  expect(open).toContain("實驗室內網");
  expect(open).toContain("服務要能從實驗室內網連到。");
  expect(open).toContain("入口強制");
  // Connect: the machine is outside, across 網際網路.
  const machine = markup(null, "machine");
  expect(machine).toContain('data-scene="route-machine"');
  expect(machine).toContain("網際網路");
  // The line under the picture says what 下一步 asks for.
  expect(machine).toContain("下一步選機器；還沒安裝 Connect 的機器，可以當場加入。");
  expect(machine).toContain('data-tour="app-new-via-machine"');
  const blocked = markup("伺服器尚未設定應用路由網域");
  expect(blocked).toContain("伺服器尚未設定應用路由網域");
  expect(blocked).toMatch(/<button[^>]*disabled=""[^>]*>下一步<\/button>/);
});

test("the category picker offers the shared list and a new name", () => {
  const known = renderToStaticMarkup(
    <CategoryField
      id="c"
      value="研究工具"
      categories={["研究工具", "未分類"]}
      onChange={() => {}}
    />,
  );
  expect(known).toContain('aria-pressed="true"');
  expect(known).toContain("新類別");
  expect(known).not.toContain('id="c"');
  const custom = renderToStaticMarkup(
    <CategoryField id="c" value="新的" categories={["未分類"]} onChange={() => {}} />,
  );
  expect(custom).toContain('id="c"');
  expect(custom).toContain('value="新的"');
});

// Grafana as production has it: a route (forward-auth entry) and the OIDC app it signs in with.
const grafanaRoute = app({
  id: "00000000-0000-4000-8000-000000000007",
  name: "Grafana",
  type: "FORWARD_AUTH",
  managedBy: "app-route",
  url: "https://grafana.apps.hsulab.test/",
  category: "監控",
  ssoApplicationId: "00000000-0000-4000-8000-000000000008",
});
const grafanaSso = app({
  id: "00000000-0000-4000-8000-000000000008",
  name: "Grafana SSO",
  type: "OIDC",
  category: "監控",
  routeApplicationId: grafanaRoute.id,
});

test("a route and its sign-in app are one row, found under both 路由 and 單一登入", () => {
  const apps = [...all, grafanaRoute, grafanaSso];
  const entries = catalogEntries(apps);
  expect(entries.map((item) => item.name)).not.toContain("Grafana SSO");
  expect(entries.filter((item) => item.name === "Grafana")).toHaveLength(1);
  expect(kindLabel(grafanaRoute)).toBe("自架服務 · 單一登入");
  expect(entryRow(grafanaRoute, { href: "#", hideMine: true, showOwner: false }).columns).toEqual([
    { label: "自架服務 · 單一登入" },
  ]);
  const names = (kind: string) =>
    filterApps(entries, { ...directoryDefaults, kind }).map((item) => item.name);
  expect(names("route")).toEqual(["Jupyter", "Status", "Grafana"]);
  expect(names("sso")).toEqual(["GitLab", "Moodle", "NAS", "Grafana"]);
  // The hidden app does not add a filter of its own.
  expect(
    kindFilters(catalogEntries([bookmark, grafanaRoute, grafanaSso])).map((o) => o.value),
  ).toEqual(["all", "bookmark", "sso", "route"]);
  // Someone who sees only the sign-in app (not the route) still gets it as a row.
  expect(catalogEntries([grafanaSso]).map((item) => item.name)).toEqual(["Grafana SSO"]);
  expect(entryIdOf(apps, grafanaSso.id)).toBe(grafanaRoute.id);
  expect(entryIdOf([grafanaSso], grafanaSso.id)).toBe(grafanaSso.id);
});

test("the sign-in app's old pages open under the route's entry", () => {
  const entry = grafanaRoute.id;
  const other = grafanaSso.id;
  for (const path of [`/admin/apps/a/${entry}/sso/access`, `/admin/apps/a/${entry}/sso/new`])
    expect(catalogPath("/admin/apps", parseCatalogView("/admin/apps", path))).toBe(path);
  expect(viewUnderRoute(entryView(other), entry)).toEqual(entryView(entry));
  expect(viewUnderRoute(entryView(other, "sso"), entry)).toEqual(entryView(entry, "sso"));
  expect(viewUnderRoute({ name: "sso-edit", id: other }, entry)).toEqual({
    name: "sso-edit",
    id: entry,
  });
  expect(viewUnderRoute(entryView(other, "access"), entry)).toEqual({
    name: "sso-access",
    id: entry,
  });
  expect(viewUnderRoute({ name: "section", id: other, section: "icon" }, entry)).toEqual(
    entryView(entry),
  );
  expect(catalogDepth({ name: "sso-access", id: entry })).toBe(2);
  expect(parentCatalogView("/admin/apps", { name: "sso-new", id: entry })).toEqual(
    entryView(entry, "access"),
  );
});

test("指定成員 lives one level below HsuLab 成員", () => {
  const path = `/services/apps/a/${id}/access/member-list`;
  const list = parseCatalogView("/services/apps", path);
  expect(catalogPath("/services/apps", list)).toBe(path);
  expect(catalogDepth(list)).toBe(3);
  expect(parentCatalogView("/services/apps", list)).toEqual({
    name: "access",
    id,
    page: "members",
  });
});

test("workspace keeps personal and team ownership but leaves admin entries to the console", () => {
  const team = { ...bookmark, mine: true, owner: { ...lab, key: "research" } };
  const managed = { ...bookmark, mine: true };
  expect([managed, team, oidc, { ...oidc, mine: false }].filter(inWorkspace)).toEqual([team, oidc]);
  const markup = renderToStaticMarkup(
    <DirectoryList
      apps={[oidc]}
      viewer={{ id: me, isAdmin: false, roles: ["admin"] }}
      hrefOf={() => "/"}
      open={() => {}}
      create={() => {}}
    />,
  );
  expect(markup).toContain("GitLab");
  expect(markup).toContain("研究工具");
});
