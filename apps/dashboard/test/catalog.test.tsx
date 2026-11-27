import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { AdminApp } from "../src/api/contract";
import { CategoryField } from "../src/components/category-field";
import { DirectoryList, entryRow } from "../src/features/catalog/directory-list";
import {
  catalogEntries,
  entryIdOf,
  filterApps,
  kindFilters,
  kindLabel,
  kindOf,
  mergeCategories,
  noFilter,
} from "../src/features/catalog/model";
import { NewItemChooser } from "../src/features/catalog/new-item";
import {
  catalogDepth,
  catalogPath,
  parentCatalogView,
  parseCatalogView,
  viewUnderRoute,
} from "../src/features/catalog/views";

const id = "1d9e6d63-8a03-4d63-806b-97cb745a8b3c";
const routeId = "6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11";
const me = "8b1f9d2e-1c3a-4e5f-9a7b-0c1d2e3f4a5b";

function app(overrides: Partial<AdminApp>): AdminApp {
  return {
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
    oidcClientId: null,
    roles: ["member"],
    directoryRoles: ["member"],
    sortOrder: 0,
    iconId: null,
    owner: null,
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
  owner: { id: me, name: "我" },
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
    "路由",
    "路由",
    "NAS",
  ]);
  expect(kindOf(app({ type: "FORWARD_AUTH" }))).toBe("gateway");
});

test("kind filters list only kinds in use; NAS is found under 單一登入", () => {
  expect(kindFilters(all).map((option) => option.label)).toEqual([
    "全部",
    "書籤",
    "單一登入",
    "路由",
  ]);
  expect(kindFilters([bookmark]).map((option) => option.value)).toEqual(["all", "bookmark"]);
  const names = (filter: Partial<typeof noFilter>) =>
    filterApps(all, { ...noFilter, ...filter }, me).map((item) => item.name);
  expect(names({ kind: "sso" })).toEqual(["GitLab", "Moodle", "NAS"]);
  expect(names({ kind: "route" })).toEqual(["Jupyter", "Status"]);
  // A category is its stored name; the old English spelling is not folded into another.
  expect(names({ category: "未分類" })).toEqual(["Wiki", "Moodle", "Status", "NAS"]);
  expect(names({ category: "Lab Services" })).toEqual(["Jupyter"]);
  // Search matches the name or the address, ignoring case.
  expect(names({ query: "NOTEBOOK" })).toEqual(["Jupyter"]);
  expect(names({ query: "git" })).toEqual(["GitLab"]);
  expect(names({ query: "wiki", kind: "sso" })).toEqual([]);
  expect(names({ mine: true })).toEqual(["GitLab"]);
  expect(names({ kind: "route", category: "研究工具" })).toEqual([]);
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
    pending: true,
    viewerId: me,
    showOwner: true,
  });
  expect(row.columns?.[0]?.label).toBe("路由");
  expect(row.address).toBe("notebook.apps.hsulab.test");
  expect(row.status?.map((state) => state.label)).toEqual(["待套用"]);
  const draft = entryRow(app({ enabled: false, listed: false }), {
    href: "/admin/apps/a/x",
    pending: false,
    viewerId: me,
    showOwner: true,
  });
  expect(draft.muted).toBe(true);
  expect(draft.status?.map((state) => state.label)).toEqual(["未啟用"]);
  const markup = renderToStaticMarkup(
    <DirectoryList
      apps={all.map((item) => ({
        ...item,
        category: item.category.replace("Lab Services", "未分類"),
      }))}
      categories={["研究工具", "未分類"]}
      pendingAppIds={new Set()}
      viewer={{ id: me, isAdmin: true }}
      hrefOf={(appId) => `/admin/apps/a/${appId}`}
      open={() => {}}
      create={() => {}}
      reload={() => {}}
    />,
  );
  for (const label of ["書籤", "單一登入", "OIDC", "SAML", "路由", "NAS", "搜尋名稱或網址"])
    expect(markup).toContain(label);
  expect(markup.replaceAll("<wbr/>", "").replaceAll(/<\/?span>/g, "")).toContain(
    "notebook.apps.hsulab.test",
  );
  expect(markup).toContain("所有類別");
  expect(markup).toContain("只看我的");
  expect(markup).toContain('data-tour="apps-new"');
  expect(markup).toContain('data-tour="apps-first"');
  // Routes open the same entry page as everything else, below the directory.
  expect(markup).toContain(`href="/admin/apps/a/${route.id}"`);
  expect(markup).not.toContain("/admin/routes");
  const member = renderToStaticMarkup(
    <DirectoryList
      apps={[oidc]}
      categories={["研究工具"]}
      pendingAppIds={new Set()}
      viewer={{ id: me, isAdmin: false }}
      hrefOf={(appId) => `/admin/apps/a/${appId}`}
      open={() => {}}
      create={() => {}}
      reload={() => {}}
    />,
  );
  expect(member).not.toContain("只看我的");
});

test("both lists share entry pages; old route links resolve to the entry", () => {
  for (const base of ["/admin/apps", "/admin/routes"] as const)
    for (const path of [
      base,
      `${base}/a/${id}`,
      `${base}/a/${id}/basics`,
      `${base}/a/${id}/sso`,
      `${base}/a/${id}/sso/edit`,
      `${base}/a/${id}/rules`,
    ])
      expect(catalogPath(base, parseCatalogView(base, path))).toBe(path);
  for (const path of [
    "/admin/apps/new",
    "/admin/apps/new/bookmark",
    "/admin/apps/new/sso",
    "/admin/apps/new/route",
  ])
    expect(catalogPath("/admin/apps", parseCatalogView("/admin/apps", path))).toBe(path);
  // 應用路由's own 新增 is the same route form.
  expect(parseCatalogView("/admin/routes", "/admin/routes/new")).toEqual({
    name: "new-kind",
    kind: "route",
  });
  expect(parseCatalogView("/admin/routes", `/admin/routes/r/${routeId}`)).toEqual({
    name: "legacy-route",
    routeId,
    rules: false,
  });
  expect(parseCatalogView("/admin/routes", `/admin/routes/r/${routeId}/rules`)).toEqual({
    name: "legacy-route",
    routeId,
    rules: true,
  });
  // Old sheet URLs land on the entry's route, unknown paths on the list.
  expect(parseCatalogView("/admin/routes", `/admin/routes/r/${routeId}/target`)).toMatchObject({
    rules: false,
  });
  expect(parseCatalogView("/admin/apps", `/admin/apps/r/${routeId}`)).toEqual({ name: "list" });
  expect(parseCatalogView("/admin/routes", "/admin/routes/networks")).toEqual({ name: "list" });
  expect(parseCatalogView("/admin/apps", "/admin/apps/a/not-an-id")).toEqual({ name: "list" });
  expect(parseCatalogView("/admin/apps", `/admin/apps/a/${id}/nope`)).toEqual({ name: "item", id });
});

test("each page knows its depth and the way back", () => {
  expect(catalogDepth({ name: "list" })).toBe(0);
  expect(catalogDepth({ name: "item", id })).toBe(1);
  expect(catalogDepth({ name: "rules", id })).toBe(2);
  expect(parentCatalogView("/admin/apps", { name: "rules", id })).toEqual({ name: "item", id });
  expect(parentCatalogView("/admin/apps", { name: "new-kind", kind: "sso" })).toEqual({
    name: "new",
  });
  expect(parentCatalogView("/admin/routes", { name: "new-kind", kind: "route" })).toEqual({
    name: "list",
  });
  expect(parentCatalogView("/admin/apps", { name: "list" })).toBeNull();
});

test("新增 asks what to add and explains why a route cannot be added yet", () => {
  const markup = (blocked: string | null) =>
    renderToStaticMarkup(
      <NewItemChooser
        back={() => {}}
        hrefOf={(kind) => `/admin/apps/new/${kind}`}
        pick={() => {}}
        routeBlocked={blocked}
      />,
    );
  const open = markup(null);
  expect(open).toContain('data-tour="app-new-type"');
  for (const kind of ["bookmark", "sso", "route"])
    expect(open).toContain(`href="/admin/apps/new/${kind}"`);
  const blocked = markup("伺服器尚未設定應用路由網域");
  expect(blocked).toContain("伺服器尚未設定應用路由網域");
  expect(blocked).not.toContain('href="/admin/apps/new/route"');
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
  expect(kindLabel(grafanaRoute)).toBe("路由 · 單一登入");
  expect(
    entryRow(grafanaRoute, { href: "#", pending: false, viewerId: me, showOwner: false }).columns,
  ).toEqual([{ label: "路由 · 單一登入" }]);
  const names = (kind: (typeof noFilter)["kind"]) =>
    filterApps(entries, { ...noFilter, kind }, me).map((item) => item.name);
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
  expect(viewUnderRoute({ name: "item", id: other }, entry)).toEqual({ name: "item", id: entry });
  expect(viewUnderRoute({ name: "sso", id: other }, entry)).toEqual({ name: "sso", id: entry });
  expect(viewUnderRoute({ name: "sso-edit", id: other }, entry)).toEqual({
    name: "sso-edit",
    id: entry,
  });
  expect(viewUnderRoute({ name: "section", id: other, section: "access" }, entry)).toEqual({
    name: "sso-access",
    id: entry,
  });
  expect(viewUnderRoute({ name: "section", id: other, section: "icon" }, entry)).toEqual({
    name: "item",
    id: entry,
  });
  expect(catalogDepth({ name: "sso-access", id: entry })).toBe(2);
  expect(parentCatalogView("/admin/apps", { name: "sso-new", id: entry })).toEqual({
    name: "item",
    id: entry,
  });
});
