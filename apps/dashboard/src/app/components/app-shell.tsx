import {
  ChevronLeft,
  Compass,
  LogOut,
  Search,
  Shield,
  ShieldCheck,
  SquareTerminal,
  UserRound,
} from "lucide-react";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import type { Me } from "@/api/contract";
import type { Crumb } from "@/components/breadcrumbs";
import { InitialAvatar } from "@/components/initial-avatar";
import { useNavBarState } from "@/components/nav-bar-state";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { NotificationBell } from "@/features/notifications/notification-bell";
import { AppLink } from "@/lib/navigate";
import { SCROLL_ROOT_ID } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";
import { useFocusLayoutState } from "../focus-layout";
import { contextHome, contextLabel, navTree, type ConsoleContext } from "../navigation";
import { prepareRouteComponent } from "../route-components";
import { prepareRouteData } from "../route-data";
import { canOpenRoute, routeOf, type RoutePath } from "../routes";
import { BrandLockup } from "./brand-mark";
import { ContextSwitcher } from "./context-switcher";
import { MobileTabBar, MoreSheet } from "./mobile-nav";
import { SidebarNav } from "./sidebar-nav";

function AccountMenu({
  me,
  context,
  navigate,
  onSwitch,
  onSignOut,
  signingOut,
  onOpenTour,
  compact,
}: {
  me: Me;
  context: ConsoleContext;
  navigate: (href: string) => void;
  onSwitch: (to: ConsoleContext) => void;
  onSignOut: () => void;
  signingOut: boolean;
  onOpenTour: () => void;
  compact?: boolean;
}) {
  const isAdmin = me.roles.includes("admin");
  const other: ConsoleContext = context === "console" ? "workspace" : "console";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`帳號選單：${me.displayName}`}
        data-tour="tour-entry"
        className={cn(
          "flex items-center gap-2.5 rounded-xl text-left transition-colors hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent",
          compact ? "size-10 justify-center rounded-full" : "w-full p-2",
        )}
      >
        <InitialAvatar name={me.displayName} className={compact ? "size-8 text-xs" : "size-9"} />
        {!compact && (
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block truncate text-[13px] font-medium">{me.displayName}</span>
            <span className="block truncate text-[11px] text-muted-foreground">{me.email}</span>
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={compact ? "bottom" : "top"}
        align="end"
        sideOffset={8}
        className="w-60"
      >
        <DropdownMenuLabel className="font-normal">
          <span className="block text-sm font-medium">{me.displayName}</span>
          <span className="block truncate text-xs text-muted-foreground">@{me.username}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate("/account")}>
          <UserRound />
          個人資料
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/security")}>
          <Shield />
          帳號安全
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/cli")}>
          <SquareTerminal />
          hsulab-cli
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenTour}>
          <Compass />
          使用導覽
        </DropdownMenuItem>
        {isAdmin && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onSwitch(other)}>
              {other === "console" ? <ShieldCheck /> : <UserRound />}
              切換到{contextLabel[other]}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={signingOut} onSelect={onSignOut}>
          <LogOut />
          {signingOut ? "登出中…" : "登出"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** ⌘K on Macs, Ctrl K elsewhere. */
const shortcutLabel =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘K" : "Ctrl K";

/**
 * Signed-in frame (docs/CONSOLE-IA.md §1–2): a sidebar with the context switcher and the
 * context's tree on wide screens; on phones a top bar, a bottom tab bar and 「更多」. The
 * console shows a thin accent bar and its name, so the mode is never in doubt.
 */
export function AppShell({
  me,
  route,
  pathname,
  context,
  trail,
  navigate,
  onSwitchContext,
  onOpenPalette,
  onSignOut,
  signingOut,
  onOpenTour,
  children,
}: {
  me: Me;
  route: RoutePath;
  /** The full path, for the active child entry (e.g. /connect/shared). */
  pathname: string;
  context: ConsoleContext;
  /** The shell-level breadcrumbs of the page; phones show its parent in the top bar. */
  trail: Crumb[];
  navigate: (href: string) => void;
  onSwitchContext: (to: ConsoleContext) => void;
  onOpenPalette: () => void;
  onSignOut: () => void;
  signingOut: boolean;
  /** Opens the guided tour's topic list. */
  onOpenTour: () => void;
  children: ReactNode;
}) {
  const isAdmin = me.roles.includes("admin");
  const connect = useConnectAvailability();
  const groups = navTree(context, { roles: me.roles, connect });
  // A confirmation or binding step (ceremony) fills the screen: no bars, no sidebar.
  const [focus, withFocus] = useFocusLayoutState();
  const bar = useNavBarState();
  // The page header's parent, or (pages without one) the shell's trail.
  const back: Crumb | undefined = bar.back ?? (trail.length >= 3 ? trail.at(-2) : undefined);
  const [moreOpen, setMoreOpen] = useState(false);
  const inConsole = context === "console";
  const warmLink = (event: SyntheticEvent) => {
    if (!(event.target instanceof Element)) return;
    const href = event.target.closest("a")?.getAttribute("href");
    if (!href?.startsWith("/")) return;
    const next = routeOf(href.split("?")[0]!);
    void prepareRouteData(next, canOpenRoute(next, me.roles));
    void prepareRouteComponent(next);
  };
  const home = contextHome[context];
  const accountMenu = (compact?: boolean) => (
    <AccountMenu
      me={me}
      context={context}
      navigate={navigate}
      onSwitch={onSwitchContext}
      onSignOut={onSignOut}
      signingOut={signingOut}
      onOpenTour={onOpenTour}
      compact={compact}
    />
  );
  return withFocus(
    <div
      onPointerOver={warmLink}
      onFocusCapture={warmLink}
      onPointerDown={warmLink}
      data-focus-layout={focus || undefined}
      data-context={context}
      className={cn(
        "relative flex h-dvh flex-col overflow-hidden",
        "lg:grid lg:grid-cols-[256px_minmax(0,1fr)]",
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-marker focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
      >
        跳到主要內容
      </a>
      {/* The console's mode cue: a thin bar along the top edge (with the label in the nav). */}
      {inConsole && !focus && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 z-40 h-[3px] bg-marker"
        />
      )}

      <aside
        aria-label="入口導覽"
        inert={focus}
        aria-hidden={focus || undefined}
        className="hidden h-dvh flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex"
      >
        <div className="flex h-16 items-center justify-between gap-2 pr-2.5 pl-4">
          <AppLink href={home} onNavigate={() => navigate(home)} className="rounded-md">
            <BrandLockup />
          </AppLink>
          <NotificationBell
            onOpen={() => navigate("/notifications")}
            current={route === "/notifications"}
          />
        </div>
        <div className="grid gap-1 px-3 pb-2">
          {isAdmin ? <ContextSwitcher context={context} onSwitch={onSwitchContext} /> : null}
          <button
            type="button"
            onClick={onOpenPalette}
            data-tour="palette-open"
            className="flex h-10 items-center gap-2.5 rounded-xl px-3 text-[13.5px] text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
          >
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="flex-1 text-left">搜尋</span>
            <kbd className="rounded-md bg-background/70 px-1.5 font-sans text-[11px]">
              {shortcutLabel}
            </kbd>
          </button>
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label="主要導覽">
          <SidebarNav groups={groups} route={route} pathname={pathname} onNavigate={navigate} />
        </nav>
        <div className="border-t border-sidebar-border p-3">{accountMenu()}</div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-dvh">
        {/* iOS 26 blurs plain content at the top edge of an installed app; a sticky bar there is
            treated as the app's own toolbar instead (as on the website workspace). The inset
            padding covers layouts that run under the status bar. */}
        <header
          inert={focus}
          aria-hidden={focus || undefined}
          className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-2 border-b border-border bg-background px-4 pt-[env(safe-area-inset-top)] lg:hidden"
        >
          {/* iOS-style bar: the brand, or the way back to the parent page; the page's title
              once its large title has scrolled away. */}
          <div className="relative mr-auto flex h-full min-w-0 flex-1 items-center">
            {back ? (
              <AppLink
                key={`back-${back.href}`}
                href={back.href}
                onNavigate={back.onNavigate ?? (() => navigate(back.href))}
                className="-ml-2 flex h-10 max-w-[55%] min-w-0 shrink-0 items-center gap-0.5 rounded-full pr-2 pl-1 text-[15px] text-primary hover:bg-accent motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-2"
              >
                <ChevronLeft className="size-5 shrink-0" aria-hidden />
                <span className="truncate">{back.label}</span>
              </AppLink>
            ) : (
              <AppLink
                href={home}
                onNavigate={() => navigate(home)}
                className={cn(
                  "rounded-md transition-opacity duration-200 motion-reduce:transition-none",
                  bar.collapsed && bar.title && "pointer-events-none opacity-0",
                )}
              >
                <BrandLockup />
                <span className="sr-only">，回到{contextLabel[context]}</span>
              </AppLink>
            )}
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute inset-y-0 left-1/2 flex max-w-[46%] -translate-x-1/2 items-center transition-opacity duration-200 motion-reduce:transition-none",
                bar.collapsed && bar.title ? "opacity-100" : "opacity-0",
              )}
            >
              <span className="truncate text-[16px] font-semibold">{bar.title}</span>
            </span>
          </div>
          {inConsole && (
            <span className="shrink-0 rounded-full bg-marker px-2.5 py-1 text-[11.5px] font-semibold">
              管理主控台
            </span>
          )}
          <NotificationBell
            onOpen={() => navigate("/notifications")}
            current={route === "/notifications"}
          />
          {accountMenu(true)}
        </header>
        {/* The only scroll container: bars stay put, and fitting pages do not scroll at all. */}
        <div
          id={SCROLL_ROOT_ID}
          // --sticky-top: where sticky tab rows and filter bars pin (under the wide-screen
          // compact title bar; phones and tablets have the shell's own bar outside this area).
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-gutter:stable] [--sticky-top:0px] lg:[--sticky-top:3rem]"
        >
          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-6xl px-4 pt-5 pb-6 outline-none sm:px-6 lg:px-10 lg:py-9"
          >
            {children}
          </main>
        </div>
      </div>

      <MobileTabBar
        hidden={focus}
        context={context}
        groups={groups}
        route={route}
        onNavigate={navigate}
        onMore={() => setMoreOpen(true)}
      />
      <MoreSheet
        open={moreOpen}
        onOpenChange={setMoreOpen}
        context={context}
        isAdmin={isAdmin}
        groups={groups}
        route={route}
        onNavigate={navigate}
        onSwitch={onSwitchContext}
        onSearch={onOpenPalette}
      />
    </div>,
  );
}
