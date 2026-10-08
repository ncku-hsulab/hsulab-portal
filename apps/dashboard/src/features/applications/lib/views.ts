import { useNestedPages } from "@/lib/nested-pages";

export const APPS_BASE = "/admin/apps";

export const appSections = ["basics", "icon", "access", "listing", "maintenance"] as const;
export type AppSection = (typeof appSections)[number];

/** The pages inside 應用目錄, from the URL below /admin/apps. */
export type View =
  | { name: "overview" }
  | { name: "new" }
  | { name: "app"; id: string }
  | { name: "section"; id: string; section: AppSection }
  | { name: "sso"; id: string }
  | { name: "sso-edit"; id: string };

export function parseView(pathname: string): View {
  const parts = pathname.slice(APPS_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "a" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1])) {
    const id = parts[1];
    if (parts[2] === "sso")
      return parts[3] === "edit" ? { name: "sso-edit", id } : { name: "sso", id };
    const section = appSections.find((value) => value === parts[2]);
    return section ? { name: "section", id, section } : { name: "app", id };
  }
  return { name: "overview" };
}

export function viewPath(view: View): string {
  switch (view.name) {
    case "overview":
      return APPS_BASE;
    case "new":
      return `${APPS_BASE}/new`;
    case "app":
      return `${APPS_BASE}/a/${view.id}`;
    case "section":
      return `${APPS_BASE}/a/${view.id}/${view.section}`;
    case "sso":
      return `${APPS_BASE}/a/${view.id}/sso`;
    case "sso-edit":
      return `${APPS_BASE}/a/${view.id}/sso/edit`;
  }
}

const depths: Record<View["name"], number> = {
  overview: 0,
  new: 1,
  app: 1,
  section: 2,
  sso: 2,
  "sso-edit": 3,
};
export const viewDepth = (view: View) => depths[view.name];

export function parentView(view: View): View | null {
  switch (view.name) {
    case "overview":
      return null;
    case "section":
    case "sso":
      return { name: "app", id: view.id };
    case "sso-edit":
      return { name: "sso", id: view.id };
    default:
      return { name: "overview" };
  }
}

export const useAppPages = () => useNestedPages(parseView, viewPath);
