import { useNestedPages } from "@/lib/nested-pages";

export const USERS_BASE = "/admin/users";

export const userSections = ["status", "roles", "mfa", "username", "email", "nas"] as const;
export type UserSection = (typeof userSections)[number];

/** The pages inside 帳號與角色, from the URL below /admin/users. */
export type View =
  | { name: "list" }
  | { name: "new" }
  | { name: "user"; id: string }
  | { name: "section"; id: string; section: UserSection };

export function parseView(pathname: string): View {
  const parts = pathname.slice(USERS_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "u" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1])) {
    const section = userSections.find((value) => value === parts[2]);
    return section ? { name: "section", id: parts[1], section } : { name: "user", id: parts[1] };
  }
  return { name: "list" };
}

export function viewPath(view: View): string {
  switch (view.name) {
    case "list":
      return USERS_BASE;
    case "new":
      return `${USERS_BASE}/new`;
    case "user":
      return `${USERS_BASE}/u/${view.id}`;
    case "section":
      return `${USERS_BASE}/u/${view.id}/${view.section}`;
  }
}

export const viewDepth = (view: View) =>
  view.name === "list" ? 0 : view.name === "section" ? 2 : 1;

export const useUserPages = () => useNestedPages(parseView, viewPath);
