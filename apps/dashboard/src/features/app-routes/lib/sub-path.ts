import { useNestedPages } from "@/lib/nested-pages";

export const ROUTES_BASE = "/admin/routes";

/** The pages inside 應用路由, from the URL below /admin/routes. */
export type View =
  | { name: "overview" }
  | { name: "new" }
  | { name: "networks" }
  | { name: "publish" }
  | { name: "route"; id: string }
  | { name: "section"; id: string; section: RouteSection }
  | { name: "rules"; id: string };

export const routeSections = ["general", "target", "access", "allowlist", "listing"] as const;
export type RouteSection = (typeof routeSections)[number];

export function parseView(pathname: string): View {
  const parts = pathname.slice(ROUTES_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "networks") return { name: "networks" };
  if (parts[0] === "publish") return { name: "publish" };
  if (parts[0] === "r" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1])) {
    if (parts[2] === "rules") return { name: "rules", id: parts[1] };
    const section = routeSections.find((value) => value === parts[2]);
    return section ? { name: "section", id: parts[1], section } : { name: "route", id: parts[1] };
  }
  return { name: "overview" };
}

export function viewPath(view: View): string {
  switch (view.name) {
    case "overview":
      return ROUTES_BASE;
    case "route":
      return `${ROUTES_BASE}/r/${view.id}`;
    case "section":
      return `${ROUTES_BASE}/r/${view.id}/${view.section}`;
    case "rules":
      return `${ROUTES_BASE}/r/${view.id}/rules`;
    default:
      return `${ROUTES_BASE}/${view.name}`;
  }
}

/** How deep a view is, so moving between them slides the right way. */
export const viewDepth = (view: View) =>
  view.name === "overview" ? 0 : view.name === "section" || view.name === "rules" ? 2 : 1;

/** The parent of each view, for the in-page way back. */
export function parentView(view: View): View | null {
  if (view.name === "overview") return null;
  if (view.name === "section" || view.name === "rules") return { name: "route", id: view.id };
  return { name: "overview" };
}

/** 應用路由's pages, from and to the URL. */
export const useSubPath = () => useNestedPages(parseView, viewPath);
