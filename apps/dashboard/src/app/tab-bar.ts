import type { TabBar, TabBarUpdate } from "@/api/contract";
import { pickTabs, type TabItem } from "@ncku-hsulab/ui/tab-model";
import type { ConsoleContext, NavNode } from "./navigation";

export { moveItem, TAB_COUNT } from "@ncku-hsulab/ui/tab-model";

/**
 * The phone tab bar (docs/UI-PATTERNS.md §2a): four entries, then 更多. Each person may choose
 * the four per context (GET /me carries the choice, so the bar is right from the first frame);
 * the API accepts only the IDs below (TabBar in the contract).
 */
export type TabId<C extends ConsoleContext = ConsoleContext> = TabBar[C][number];

/**
 * Every page that may be a tab, most important first. The default bar is the first four that
 * this person can open; a page that drops out (Connect not answering) is replaced by the next.
 * 個人 (/account) also holds 帳號安全, which is never a tab of its own.
 */
export const tabPriority: { [C in ConsoleContext]: TabId<C>[] } = {
  workspace: [
    "/account",
    "/",
    "/mailbox",
    "/connect",
    "/announcements",
    "/services/apps",
    "/status",
    "/docs",
    "/cli",
  ],
  console: [
    "/admin",
    "/admin/users",
    "/admin/apps",
    "/admin/connect",
    "/",
    "/admin/mailboxes",
    "/admin/nas",
    "/admin/tokens",
    "/admin/sync",
    "/admin/audit",
    "/admin/system",
    "/status",
    "/docs",
  ],
};

export const isTabId = (context: ConsoleContext, path: string): path is TabId =>
  (tabPriority[context] as string[]).includes(path);

const tabItems = new WeakMap<NavNode, TabItem>();

/**
 * A page as the shared tab bar sees it: its path is its ID, its short name the tab's. One object
 * per node, so the bar, the 更多 sheet and its editor see the same page as the same item
 * (@ncku-hsulab/ui 0.1.4 compares them by object in 編輯分頁列).
 */
export function toTabItem(node: NavNode): TabItem {
  let item = tabItems.get(node);
  if (!item) {
    item = {
      id: node.path,
      href: node.path,
      label: node.short,
      title: node.label,
      icon: node.icon,
    };
    tabItems.set(node, item);
  }
  return item;
}

/**
 * The bar's four nodes: the person's choice (or the default order), keeping only pages they can
 * open now, filled from the priority list so the bar always has four when there are four.
 */
export function tabNodes(
  context: ConsoleContext,
  chosen: readonly string[] | undefined,
  nodes: readonly NavNode[],
): NavNode[] {
  const items = nodes.map((node) => ({ ...toTabItem(node), node }));
  return pickTabs(chosen?.length ? chosen : undefined, tabPriority[context], items).map(
    (item) => item.node,
  );
}

/** The request that stores `paths` (four tab IDs, or none for the default) for a context. */
export function tabBarUpdate(context: ConsoleContext, paths: readonly string[]): TabBarUpdate {
  return context === "console"
    ? { context, tabs: tabPriority.console.filter((id) => paths.includes(id)).sort(byOrder(paths)) }
    : {
        context,
        tabs: tabPriority.workspace.filter((id) => paths.includes(id)).sort(byOrder(paths)),
      };
}
const byOrder = (paths: readonly string[]) => (a: string, b: string) =>
  paths.indexOf(a) - paths.indexOf(b);
