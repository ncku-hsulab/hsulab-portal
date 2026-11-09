import { useNestedPages } from "@/lib/nested-pages";

export const ROUTES_BASE = "/admin/routes";

/** The pages inside 應用路由, from the URL below /admin/routes. */
export type View =
  | { name: "overview" }
  | { name: "new" }
  | { name: "route"; id: string }
  | { name: "rules"; id: string };

export const routeSections = [
  "general",
  "ingress",
  "target",
  "access",
  "allowlist",
  "listing",
] as const;
export type RouteSection = (typeof routeSections)[number];

export function parseView(pathname: string): View {
  const parts = pathname.slice(ROUTES_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  // Settings, networks and 套用 open as sheets; their old URLs land on the page beneath.
  if (parts[0] === "r" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1]))
    return parts[2] === "rules" ? { name: "rules", id: parts[1] } : { name: "route", id: parts[1] };
  return { name: "overview" };
}

export function viewPath(view: View): string {
  switch (view.name) {
    case "overview":
      return ROUTES_BASE;
    case "route":
      return `${ROUTES_BASE}/r/${view.id}`;
    case "rules":
      return `${ROUTES_BASE}/r/${view.id}/rules`;
    default:
      return `${ROUTES_BASE}/${view.name}`;
  }
}

/** How deep a view is, so moving between them slides the right way. */
export const viewDepth = (view: View) =>
  view.name === "overview" ? 0 : view.name === "rules" ? 2 : 1;

/** The parent of each view, for the in-page way back. */
export function parentView(view: View): View | null {
  if (view.name === "overview") return null;
  if (view.name === "rules") return { name: "route", id: view.id };
  return { name: "overview" };
}

/** 應用路由's pages, from and to the URL. */
export const useSubPath = () => useNestedPages(parseView, viewPath);
