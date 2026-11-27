import { useNestedPages } from "@/lib/nested-pages";
import { appSections, type AppSection } from "@/features/applications/lib/views";

/**
 * 應用目錄 (/admin/apps) and 應用路由 (/admin/routes) share one set of pages: an entry's
 * detail page and its settings live below either list, so going back returns where one came
 * from. Old route links (/admin/routes/r/<route id>) are resolved to the entry's app.
 */
export type CatalogBase = "/admin/apps" | "/admin/routes";
export type NewKind = "bookmark" | "sso" | "route";
export const newKinds: readonly NewKind[] = ["bookmark", "sso", "route"];

export type CatalogView =
  | { name: "list" }
  /** 新增: what to add. 應用路由's own 新增 goes straight to a route. */
  | { name: "new" }
  | { name: "new-kind"; kind: NewKind }
  | { name: "item"; id: string }
  | { name: "section"; id: string; section: AppSection }
  | { name: "sso"; id: string }
  | { name: "sso-edit"; id: string }
  | { name: "rules"; id: string }
  /** An old /admin/routes/r/<route id> link, until the route's app is known. */
  | { name: "legacy-route"; routeId: string; rules: boolean };

const UUID = /^[0-9a-f-]{36}$/;

export function parseCatalogView(base: CatalogBase, pathname: string): CatalogView {
  const parts = pathname.slice(base.length).split("/").filter(Boolean);
  if (parts[0] === "new") {
    if (base === "/admin/routes") return { name: "new-kind", kind: "route" };
    const kind = newKinds.find((value) => value === parts[1]);
    return kind ? { name: "new-kind", kind } : { name: "new" };
  }
  if (parts[0] === "a" && parts[1] && UUID.test(parts[1])) {
    const id = parts[1];
    if (parts[2] === "sso")
      return parts[3] === "edit" ? { name: "sso-edit", id } : { name: "sso", id };
    if (parts[2] === "rules") return { name: "rules", id };
    const section = appSections.find((value) => value === parts[2]);
    return section ? { name: "section", id, section } : { name: "item", id };
  }
  // Route settings, networks and 套用 used to have URLs of their own; they land on the page.
  if (base === "/admin/routes" && parts[0] === "r" && parts[1] && UUID.test(parts[1]))
    return { name: "legacy-route", routeId: parts[1], rules: parts[2] === "rules" };
  return { name: "list" };
}

export function catalogPath(base: CatalogBase, view: CatalogView): string {
  switch (view.name) {
    case "list":
      return base;
    case "new":
      return `${base}/new`;
    case "new-kind":
      return base === "/admin/routes" ? `${base}/new` : `${base}/new/${view.kind}`;
    case "item":
      return `${base}/a/${view.id}`;
    case "section":
      return `${base}/a/${view.id}/${view.section}`;
    case "sso":
      return `${base}/a/${view.id}/sso`;
    case "sso-edit":
      return `${base}/a/${view.id}/sso/edit`;
    case "rules":
      return `${base}/a/${view.id}/rules`;
    case "legacy-route":
      return `${base}/r/${view.routeId}${view.rules ? "/rules" : ""}`;
  }
}

/** How deep a page sits, so moving between them slides the right way. */
export function catalogDepth(view: CatalogView): number {
  switch (view.name) {
    case "list":
      return 0;
    case "new":
    case "item":
    case "legacy-route":
      return 1;
    case "new-kind":
    case "section":
    case "sso":
    case "rules":
      return 2;
    case "sso-edit":
      return 3;
  }
}

export function parentCatalogView(base: CatalogBase, view: CatalogView): CatalogView | null {
  switch (view.name) {
    case "list":
      return null;
    case "new-kind":
      return base === "/admin/routes" ? { name: "list" } : { name: "new" };
    case "section":
    case "sso":
    case "rules":
      return { name: "item", id: view.id };
    case "sso-edit":
      return { name: "sso", id: view.id };
    default:
      return { name: "list" };
  }
}

const parseApps = (pathname: string) => parseCatalogView("/admin/apps", pathname);
const pathApps = (view: CatalogView) => catalogPath("/admin/apps", view);
const parseRoutes = (pathname: string) => parseCatalogView("/admin/routes", pathname);
const pathRoutes = (view: CatalogView) => catalogPath("/admin/routes", view);

const pagesOf = {
  "/admin/apps": [parseApps, pathApps],
  "/admin/routes": [parseRoutes, pathRoutes],
} as const;

/** The pages below one list, from and to the URL. */
export function useCatalogPages(base: CatalogBase) {
  const [parse, toPath] = pagesOf[base];
  return useNestedPages(parse, toPath);
}
