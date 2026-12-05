import { Ellipsis, Search, X } from "lucide-react";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { keepOpenForTour, usePanelModal } from "@/features/onboarding/launcher";
import { AppLink } from "@/lib/navigate";
import { holds, tabBarPaths, type ConsoleContext, type NavGroup } from "../navigation";
import type { RoutePath } from "../routes";
import { cn } from "@/lib/utils";
import { ContextSwitcher } from "./context-switcher";
import { NavBadge, tourAnchor, type NavBadges } from "./sidebar-nav";

const tabClass =
  "flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-primary";

/** Phones: the context's first entries, then 「更多」 for the rest of its tree. */
export function MobileTabBar({
  hidden,
  context,
  groups,
  route,
  onNavigate,
  onMore,
  badges = {},
}: {
  /** A ceremony covers the screen: the bar stays in place but is inert underneath it. */
  hidden?: boolean;
  context: ConsoleContext;
  groups: NavGroup[];
  route: RoutePath;
  onNavigate: (href: string) => void;
  onMore: () => void;
  badges?: NavBadges;
}) {
  const nodes = groups.flatMap((group) => group.items);
  const tabs = tabBarPaths[context]
    .map((path) => nodes.find((node) => node.path === path))
    .filter((node) => node !== undefined);
  const inTabs = tabs.some((node) => holds(node, route));
  // Something unread behind 更多 (公告) puts a dot on it.
  const moreUnread = nodes.some((node) => !tabs.includes(node) && (badges[node.path] ?? 0) > 0);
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
            <li key={node.path} className="flex-1">
              <AppLink
                href={node.path}
                onNavigate={() => onNavigate(node.path)}
                aria-current={holds(node, route) ? "page" : undefined}
                data-tour={tourAnchor("nav", node.path)}
                className={tabClass}
              >
                <Icon className="size-5" aria-hidden />
                {node.short}
              </AppLink>
            </li>
          );
        })}
        <li className="flex-1">
          <button
            type="button"
            onClick={onMore}
            aria-haspopup="dialog"
            aria-current={inTabs ? undefined : "page"}
            data-tour="nav-more"
            className={tabClass}
          >
            <span className="relative">
              <Ellipsis className="size-5" aria-hidden />
              {moreUnread && (
                <span
                  aria-hidden
                  className="absolute -top-0.5 -right-1 size-2 rounded-full bg-primary"
                />
              )}
            </span>
            更多
            {moreUnread && <span className="sr-only">，有未讀</span>}
          </button>
        </li>
      </ul>
    </nav>
  );
}

/** 「更多」: the context switch (admins), search, and the whole tree of the context. */
export function MoreSheet({
  open,
  onOpenChange,
  context,
  isAdmin,
  groups,
  route,
  onNavigate,
  onSwitch,
  onSearch,
  badges = {},
}: {
  badges?: NavBadges;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context: ConsoleContext;
  isAdmin: boolean;
  groups: NavGroup[];
  route: RoutePath;
  onNavigate: (href: string) => void;
  onSwitch: (to: ConsoleContext) => void;
  onSearch: () => void;
}) {
  // While the tour points inside the sheet, its note must stay usable: no focus trap.
  const modal = usePanelModal(open);
  return (
    <Sheet open={open} onOpenChange={onOpenChange} modal={modal}>
      <SheetContent
        side="bottom"
        data-tour="sheet"
        onInteractOutside={keepOpenForTour}
        // Opened by the tour: focus stays on its note rather than the sheet's close button.
        onOpenAutoFocus={(event) => !modal && event.preventDefault()}
        showCloseButton={false}
        className="max-h-[85dvh] gap-0 overflow-y-auto rounded-t-[28px] border-0 px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
      >
        <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" aria-hidden />
        <SheetTitle className="sr-only">更多頁面</SheetTitle>
        <SheetDescription className="sr-only">這個工作區的所有頁面</SheetDescription>
        {/* One row of equal-height controls: switcher, search, then close in the same muted style. */}
        <div className="mt-4 flex items-center gap-2">
          {isAdmin && (
            <ContextSwitcher
              context={context}
              onSwitch={(to) => {
                onOpenChange(false);
                onSwitch(to);
              }}
              className="min-w-0 flex-1 bg-muted/70"
            />
          )}
          <button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onSearch();
            }}
            className={cn(
              "flex h-10 items-center gap-2 rounded-xl bg-muted/70 px-3 text-sm text-muted-foreground",
              isAdmin ? "shrink-0" : "min-w-0 flex-1",
            )}
          >
            <Search className="size-4" aria-hidden />
            搜尋
          </button>
          <SheetClose
            aria-label="關閉"
            data-tour="sheet-close"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </SheetClose>
        </div>
        {groups.map((group, index) => (
          <section
            key={group.title ?? index}
            aria-label={group.title ?? "主要"}
            data-tour={group.title ? `sheet-group-${index}` : undefined}
          >
            {group.title && <h2 className="px-2 pt-4 text-base font-semibold">{group.title}</h2>}
            <ul className="mt-3 grid grid-cols-2 gap-2">
              {group.items.map((node) => {
                const Icon = node.icon;
                return (
                  <li key={node.path}>
                    <AppLink
                      href={node.path}
                      onNavigate={() => {
                        onOpenChange(false);
                        onNavigate(node.path);
                      }}
                      aria-current={holds(node, route) ? "page" : undefined}
                      data-tour={tourAnchor("sheet", node.path)}
                      className="flex min-h-12 items-center gap-2.5 rounded-2xl bg-muted/70 px-3 text-sm font-medium aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground"
                    >
                      <Icon className="size-4 text-muted-foreground" aria-hidden />
                      <span className="truncate">{node.label}</span>
                      <NavBadge count={badges[node.path]} />
                    </AppLink>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </SheetContent>
    </Sheet>
  );
}
