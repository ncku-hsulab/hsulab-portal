import { scrollContentTo } from "@/lib/scroll-root";
import { useEffect, useState } from "react";
import { LOCATION_CHANGED } from "@/app/routes";

export const ROUTES_BASE = "/admin/routes";

/** The pages inside 應用路由, from the URL below /admin/routes. */
export type View =
  | { name: "overview" }
  | { name: "new" }
  | { name: "networks" }
  | { name: "publish" }
  | { name: "route"; id: string }
  | { name: "section"; id: string; section: RouteSection };

export const routeSections = ["general", "target", "access", "allowlist", "listing"] as const;
export type RouteSection = (typeof routeSections)[number];

export function parseView(pathname: string): View {
  const parts = pathname.slice(ROUTES_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "networks") return { name: "networks" };
  if (parts[0] === "publish") return { name: "publish" };
  if (parts[0] === "r" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1])) {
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
    default:
      return `${ROUTES_BASE}/${view.name}`;
  }
}

/** How deep a view is, so moving between them slides the right way. */
export const viewDepth = (view: View) =>
  view.name === "overview" ? 0 : view.name === "section" ? 2 : 1;

/** The parent of each view, for the in-page way back. */
export function parentView(view: View): View | null {
  if (view.name === "overview") return null;
  if (view.name === "section") return { name: "route", id: view.id };
  return { name: "overview" };
}

/**
 * Follows the URL below /admin/routes: browser back/forward and the app's own navigation.
 * `go` pushes a new page; `replace` swaps the current one (e.g. after creating or deleting).
 */
export function useSubPath() {
  const [view, setView] = useState<View>(() => parseView(window.location.pathname));
  useEffect(() => {
    const sync = () => setView(parseView(window.location.pathname));
    window.addEventListener("popstate", sync);
    window.addEventListener(LOCATION_CHANGED, sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(LOCATION_CHANGED, sync);
    };
  }, []);
  const move = (next: View, replace: boolean) => {
    const path = viewPath(next);
    // Entries pushed here know the previous entry is a page of this section.
    if (window.location.pathname !== path)
      window.history[replace ? "replaceState" : "pushState"](
        { inSection: !replace || Boolean(window.history.state?.inSection) },
        "",
        path,
      );
    setView(next);
    scrollContentTo(0);
  };
  return {
    view,
    go: (next: View) => move(next, false),
    replace: (next: View) => move(next, true),
    /** Back to the parent page: the real history entry when we came from it, else a replace. */
    back: (parent: View) => {
      if (window.history.state?.inSection) window.history.back();
      else move(parent, true);
    },
  };
}
