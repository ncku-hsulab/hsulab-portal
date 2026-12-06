import { Ellipsis, Search, X } from "lucide-react";
import { useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { Row, Section } from "@/components/list";
import { NavButton } from "@/components/page-layout";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";
import { tabHolds, type ConsoleContext, type NavGroup, type NavNode } from "../navigation";
import type { RoutePath } from "../routes";
import { isTabId, tabNodes, TAB_COUNT } from "../tab-bar";
import { ContextSwitcher } from "./context-switcher";
import { NavBadge, tourAnchor, type NavBadges } from "./sidebar-nav";
import { TabBarEditor } from "./tab-bar-editor";

const tabClass =
  "flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground transition-opacity active:opacity-60 aria-[current=page]:font-semibold aria-[current=page]:text-primary";

/** How long 更多 is held before it opens 編輯分頁列. */
const LONG_PRESS_MS = 500;

/** Phones: the person's four tabs (tab-bar.ts), then 「更多」 for the rest of the context. */
export function MobileTabBar({
  hidden,
  tabs,
  others,
  route,
  onNavigate,
  onMore,
  onEdit,
  badges = {},
}: {
  /** A ceremony covers the screen: the bar stays in place but is inert underneath it. */
  hidden?: boolean;
  tabs: NavNode[];
  /** The pages under 更多, for its unread dot. */
  others: NavNode[];
  route: RoutePath;
  onNavigate: (href: string) => void;
  onMore: () => void;
  /** Holding 更多: straight to 編輯分頁列. */
  onEdit: () => void;
  badges?: NavBadges;
}) {
  const inTabs = tabs.some((node) => tabHolds(node, route));
  // Something unread behind 更多 (公告) puts a dot on it.
  const moreUnread = others.some((node) => (badges[node.path] ?? 0) > 0);
  const hold = useLongPress(onEdit);
  return (
    <nav
      aria-label="快速導覽"
      inert={hidden}
      aria-hidden={hidden || undefined}
      className="relative z-30 shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="mx-auto flex max-w-lg">
        {tabs.map((node) => {
          const Icon = node.icon;
          return (
            <li key={node.path} className="min-w-0 flex-1">
              <AppLink
                href={node.path}
                onNavigate={() => onNavigate(node.path)}
                aria-current={tabHolds(node, route) ? "page" : undefined}
                data-tour={tourAnchor("nav", node.path)}
                className={tabClass}
              >
                <span className="relative">
                  <Icon className="size-5" aria-hidden />
                  <TabDot count={badges[node.path]} />
                </span>
                <span className="max-w-full truncate px-1">{node.short}</span>
              </AppLink>
            </li>
          );
        })}
        <li className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              if (!hold.fired()) onMore();
            }}
            {...hold.handlers}
            aria-haspopup="dialog"
            aria-current={inTabs ? undefined : "page"}
            data-tour="nav-more"
            // Held, it edits the bar: no iOS callout or text selection on the way.
            className={cn(tabClass, "select-none [-webkit-touch-callout:none]")}
          >
            <span className="relative">
              <Ellipsis className="size-5" aria-hidden />
              <TabDot count={moreUnread ? 1 : 0} />
            </span>
            更多
            {moreUnread && <span className="sr-only">，有未讀</span>}
          </button>
        </li>
      </ul>
    </nav>
  );
}

function TabDot({ count }: { count: number | undefined }) {
  if (!count) return null;
  return <span aria-hidden className="absolute -top-0.5 -right-1 size-2 rounded-full bg-primary" />;
}

/**
 * Press and hold with pointer events and a timer (any pointer; the element is a button, never a
 * link, so iOS shows no link preview). `fired` tells the click that follows to do nothing.
 */
function useLongPress(onHold: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const held = useRef(false);
  const cancel = () => {
    window.clearTimeout(timer.current);
    origin.current = null;
  };
  return {
    fired: () => {
      const value = held.current;
      held.current = false;
      return value;
    },
    handlers: {
      onPointerDown: (event: PointerEvent) => {
        held.current = false;
        origin.current = { x: event.clientX, y: event.clientY };
        timer.current = window.setTimeout(() => {
          held.current = true;
          origin.current = null;
          onHold();
        }, LONG_PRESS_MS);
      },
      onPointerMove: (event: PointerEvent) => {
        const from = origin.current;
        if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (event: MouseEvent) => event.preventDefault(),
    },
  };
}

const same = (a: readonly NavNode[], b: readonly NavNode[]) =>
  a.length === b.length && a.every((node, index) => node === b[index]);

/**
 * 「更多」: the context switch (admins), search, and the pages that are not in the tab bar, as
 * inset groups of rows (any number of pages reads evenly). 編輯 changes the tab bar.
 */
export function MoreSheet({
  open,
  onOpenChange,
  editing,
  onEditingChange,
  context,
  isAdmin,
  groups,
  tabs,
  defaultTabs,
  onSaveTabs,
  onNavigate,
  onSwitch,
  onSearch,
  badges = {},
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  context: ConsoleContext;
  isAdmin: boolean;
  groups: NavGroup[];
  tabs: NavNode[];
  /** The bar without a choice of the person's own. */
  defaultTabs: NavNode[];
  /** The four tabs in order; an empty list for the default order. */
  onSaveTabs: (paths: string[]) => void;
  onNavigate: (href: string) => void;
  onSwitch: (to: ConsoleContext) => void;
  onSearch: () => void;
  badges?: NavBadges;
}) {
  // Editing starts from the bar as it is (from 編輯, or by holding 更多).
  const [draft, setDraft] = useState<NavNode[]>(tabs);
  const [wasEditing, setWasEditing] = useState(editing);
  if (editing !== wasEditing) {
    setWasEditing(editing);
    if (editing) setDraft(tabs);
  }

  const nodes = groups.flatMap((group) => group.items);
  const done = () => {
    // Fewer than four: the bar fills up from the default order (tab-bar.ts).
    const final = tabNodes(
      context,
      draft.map((node) => node.path),
      nodes,
    );
    if (!same(final, tabs))
      onSaveTabs(
        same(final, defaultTabs) || final.length < TAB_COUNT ? [] : final.map((node) => node.path),
      );
    onEditingChange(false);
  };
  const isDefault = same(draft, defaultTabs);

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onEditingChange(false);
        onOpenChange(next);
      }}
    >
      <SheetContent
        side="bottom"
        data-tour="sheet"
        showCloseButton={false}
        className="gap-0 overflow-y-auto rounded-t-[28px] border-0 bg-background px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] [--sheet-max:85dvh]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" aria-hidden />
        <SheetDescription className="sr-only">
          {editing ? "選擇分頁列的四個頁面與順序" : "這個工作區的其他頁面"}
        </SheetDescription>
        {/* iOS sheet bar: an action at each side, the title centred. */}
        <div className="sticky -top-px z-20 -mx-4 mt-2 flex min-h-11 items-center justify-between bg-background px-4">
          {editing ? (
            <NavButton strong={false} onClick={() => onEditingChange(false)}>
              取消
            </NavButton>
          ) : (
            <NavButton strong={false} onClick={() => onEditingChange(true)} tour="tab-bar-edit">
              編輯
            </NavButton>
          )}
          <SheetTitle className="pointer-events-none absolute inset-x-20 truncate text-center text-[17px] font-semibold">
            {editing ? "編輯分頁列" : "更多"}
          </SheetTitle>
          {editing ? (
            <NavButton onClick={done}>完成</NavButton>
          ) : (
            <SheetClose
              aria-label="關閉"
              data-tour="sheet-close"
              className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </SheetClose>
          )}
        </div>
        <div className="mt-3">
          {editing ? (
            <TabBarEditor
              tabs={draft}
              // Only pages that may be a tab (帳號安全 is part of 個人).
              others={nodes.filter((node) => !draft.includes(node) && isTabId(context, node.path))}
              onChange={setDraft}
              onReset={isDefault ? undefined : () => setDraft(defaultTabs)}
            />
          ) : (
            <MorePages
              context={context}
              isAdmin={isAdmin}
              groups={groups}
              tabs={tabs}
              badges={badges}
              onNavigate={(href) => {
                onOpenChange(false);
                onNavigate(href);
              }}
              onSwitch={(to) => {
                onOpenChange(false);
                onSwitch(to);
              }}
              onSearch={() => {
                onOpenChange(false);
                onSearch();
              }}
            />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function MorePages({
  context,
  isAdmin,
  groups,
  tabs,
  badges,
  onNavigate,
  onSwitch,
  onSearch,
}: {
  context: ConsoleContext;
  isAdmin: boolean;
  groups: NavGroup[];
  tabs: NavNode[];
  badges: NavBadges;
  onNavigate: (href: string) => void;
  onSwitch: (to: ConsoleContext) => void;
  onSearch: () => void;
}) {
  return (
    <>
      <div className="mb-6 flex items-center gap-2">
        {isAdmin && (
          <ContextSwitcher
            context={context}
            onSwitch={onSwitch}
            className="min-w-0 flex-1 bg-card"
          />
        )}
        <button
          type="button"
          onClick={onSearch}
          className={cn(
            "flex h-10 items-center gap-2 rounded-xl bg-card px-3 text-sm text-muted-foreground",
            isAdmin ? "shrink-0" : "min-w-0 flex-1",
          )}
        >
          <Search className="size-4" aria-hidden />
          搜尋
        </button>
      </div>
      {groups.map((group, index) => {
        const items = group.items.filter((node) => !tabs.includes(node));
        if (items.length === 0) return null;
        return (
          <Section
            key={group.title ?? index}
            inset
            caption={group.title}
            label={group.title ? undefined : "主要"}
            tour={group.title ? `sheet-group-${index}` : undefined}
          >
            {items.map((node) => (
              <Row
                key={node.path}
                icon={node.icon}
                label={node.label}
                href={node.path}
                onNavigate={() => onNavigate(node.path)}
                trailing={<NavBadge count={badges[node.path]} />}
                tour={tourAnchor("sheet", node.path)}
              />
            ))}
          </Section>
        );
      })}
    </>
  );
}
