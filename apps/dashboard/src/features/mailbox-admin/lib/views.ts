import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";

export const MAILBOXES_BASE = "/admin/mailboxes";

/** A mailbox's tabs (docs/CONSOLE-IA.md §3.3), each its own URL. */
export const mailboxTabs = ["overview", "access", "settings", "activity"] as const;
export type MailboxTab = (typeof mailboxTabs)[number];
export const mailboxTabLabel: Record<MailboxTab, string> = {
  overview: "概覽",
  access: "誰可以讀",
  settings: "設定",
  activity: "活動",
};

/** The pages inside 信箱管理, from the URL below /admin/mailboxes. */
export type View =
  | { name: "overview" }
  | { name: "new" }
  | { name: "mailbox"; id: string; tab: MailboxTab };

export function parseView(pathname: string): View {
  const parts = pathname.slice(MAILBOXES_BASE.length).split("/").filter(Boolean);
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "m" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1])) {
    // The old 名稱 page is part of 設定 now.
    const asked = parts[2] === "name" ? "settings" : parts[2];
    const tab = mailboxTabs.find((value) => value === asked) ?? "overview";
    return { name: "mailbox", id: parts[1], tab };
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
      return view.tab === "overview"
        ? `${MAILBOXES_BASE}/m/${view.id}`
        : `${MAILBOXES_BASE}/m/${view.id}/${view.tab}`;
  }
}

export const viewDepth = (view: View) => (view.name === "overview" ? 0 : 1);

export const useMailboxPages = () => useNestedPages(parseView, viewPath);
