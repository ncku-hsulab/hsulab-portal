import { useNestedPages } from "@/lib/nested-pages";

export const MAILBOXES_BASE = "/admin/mailboxes";

export const mailboxSections = ["name", "access"] as const;
export type MailboxSection = (typeof mailboxSections)[number];

/** The pages inside 信箱管理, from the URL below /admin/mailboxes. */
export type View =
  | { name: "overview" }
  | { name: "new" }
  | { name: "mailbox"; id: string }
  | { name: "section"; id: string; section: MailboxSection };

export function parseView(pathname: string): View {
  const parts = pathname.slice(MAILBOXES_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "m" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1])) {
    const section = mailboxSections.find((value) => value === parts[2]);
    return section ? { name: "section", id: parts[1], section } : { name: "mailbox", id: parts[1] };
  }
  return { name: "overview" };
}

export function viewPath(view: View): string {
  switch (view.name) {
    case "overview":
      return MAILBOXES_BASE;
    case "new":
      return `${MAILBOXES_BASE}/new`;
    case "mailbox":
      return `${MAILBOXES_BASE}/m/${view.id}`;
    case "section":
      return `${MAILBOXES_BASE}/m/${view.id}/${view.section}`;
  }
}

export const viewDepth = (view: View) =>
  view.name === "overview" ? 0 : view.name === "section" ? 2 : 1;

export function parentView(view: View): View | null {
  if (view.name === "overview") return null;
  if (view.name === "section") return { name: "mailbox", id: view.id };
  return { name: "overview" };
}

export const useMailboxPages = () => useNestedPages(parseView, viewPath);
