import {
  ChevronLeft,
  Compass,
  LogOut,
  Settings2,
  Shield,
  SquareTerminal,
  UserRound,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import type { Me } from "@/api/contract";
import { InitialAvatar } from "@/components/initial-avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { SCROLL_ROOT_ID } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";
import {
  bottomNav,
  canOpenRoute,
  canUseServices,
  memberNav,
  visibleServiceNav,
  parentOf,
  routeLabel,
  sectionOf,
  isRoutePath,
  type NavItem,
  type RoutePath,
} from "../routes";
import { BrandLockup } from "./brand-mark";
import { keepOpenForTour, usePanelModal } from "@/features/onboarding/launcher";
import { prepareRouteData } from "../route-data";
import { prepareRouteComponent } from "../route-components";
import { NotificationBell } from "@/features/notifications/notification-bell";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { useFocusLayoutState } from "../focus-layout";

type Navigate = (path: RoutePath) => void;

/** The tour's anchor for a page link, e.g. /admin/routes → nav-admin-routes. */
const tourAnchor = (path: RoutePath) => `nav-${path.slice(1).replaceAll("/", "-")}`;

/** A same-tab link that navigates without reloading, but still works as a normal link. */
function NavAnchor({
  path,
  goTo,
  className,
  children,
  current,
  tour,
}: {
  path: RoutePath;
  goTo: Navigate;
  className?: string;
  children: ReactNode;
  current: boolean;
  /** A `data-tour` anchor for the guided tour. */
  tour?: string;
}) {
  function click(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    goTo(path);
  }
  return (
    <a
      href={path}
      onClick={click}
      aria-current={current ? "page" : undefined}
      data-tour={tour}
      className={className}
    >
      {children}
    </a>
  );
}

function SidebarGroup({
  title,
  items,
  route,
  goTo,
}: {
  title: string;
  items: NavItem[];
  route: RoutePath;
  goTo: Navigate;
}) {
  const reduced = useReducedMotion();
  return (
    <div className="mt-5 first:mt-1">
      <p className="mb-1 px-3 text-[11px] font-medium tracking-wider text-muted-foreground">
        {title}
      </p>
      <ul className="grid gap-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          const active = item.path === sectionOf(route);
          return (
            <li key={item.path}>
              <NavAnchor
                path={item.path}
                goTo={goTo}
                current={active}
                tour={tourAnchor(item.path)}
                className={cn(
                  "relative flex h-9 items-center gap-3 rounded-full px-3 text-[13.5px] transition-colors",
                  active
                    ? "font-semibold text-primary-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-foreground",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="sidebar-active"
                    className="absolute inset-0 rounded-full bg-primary"
                    transition={
                      reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 40 }
                    }
                  />
                )}
                <Icon className="relative size-4 shrink-0" aria-hidden />
                <span className="relative truncate">{item.label}</span>
              </NavAnchor>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function AccountMenu({
  me,
  goTo,
  onSignOut,
  signingOut,
  onOpenTour,
  compact,
}: {
  me: Me;
  goTo: Navigate;
  onSignOut: () => void;
  signingOut: boolean;
  onOpenTour: () => void;
  compact?: boolean;
}) {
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
        <DropdownMenuItem onSelect={() => goTo("/account")}>
          <UserRound />
          我的帳號
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => goTo("/security")}>
          <Shield />
          帳號安全
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => goTo("/cli")}>
          <SquareTerminal />
          hsulab-cli
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenTour}>
          <Compass />
          使用導覽
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={signingOut} onSelect={onSignOut}>
          <LogOut />
          {signingOut ? "登出中…" : "登出"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MobileTabBar({
  hidden,
  route,
  goTo,
  isAdmin,
  services,
  onAdmin,
}: {
  /** A ceremony covers the screen: the bar stays in place but is inert underneath it. */
  hidden?: boolean;
  route: RoutePath;
  goTo: Navigate;
  isAdmin: boolean;
  services: boolean;
  onAdmin: () => void;
}) {
  const inAdmin = route.startsWith("/admin/");
  return (
    <nav
      aria-label="快速導覽"
      inert={hidden}
      aria-hidden={hidden || undefined}
      className="relative z-30 shrink-0 border-t border-border bg-background pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="mx-auto flex max-w-lg">
        {memberNav
          .filter((item) => item.tabBar !== false)
          .map((item) => {
            const Icon = item.icon;
            return (
              <li key={item.path} className="flex-1">
                <NavAnchor
                  path={item.path}
                  goTo={goTo}
                  current={sectionOf(route) === item.path}
                  tour={tourAnchor(item.path)}
                  className="flex h-16 flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-primary"
                >
                  <Icon className="size-5" aria-hidden />
                  {item.short}
                </NavAnchor>
              </li>
            );
          })}
        {services && (
          <li className="flex-1">
            <button
              type="button"
              onClick={onAdmin}
              aria-current={inAdmin ? "page" : undefined}
              data-tour="nav-services"
              className="flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-primary"
            >
              <Settings2 className="size-5" aria-hidden />
              {isAdmin ? "管理" : "服務"}
            </button>
          </li>
        )}
      </ul>
    </nav>
  );
}

/**
 * Signed-in frame: a sidebar on wide screens; on phones a top bar with the account menu,
 * a bottom tab bar and a sheet with the admin pages.
 */
export function AppShell({
  me,
  route,
  goTo,
  onSignOut,
  signingOut,
  onOpenTour,
  children,
}: {
  me: Me;
  route: RoutePath;
  goTo: Navigate;
  onSignOut: () => void;
  signingOut: boolean;
  /** Opens the guided tour's topic list. */
  onOpenTour: () => void;
  children: ReactNode;
}) {
  const isAdmin = me.roles.includes("admin");
  const services = canUseServices(me.roles);
  const serviceItems = visibleServiceNav(useConnectAvailability());
  const bottomGroup = bottomNav(isAdmin);
  // A confirmation or binding step (ceremony) fills the screen: no bars, no sidebar.
  const [focus, withFocus] = useFocusLayoutState();
  const reduced = useReducedMotion();
  const parent = parentOf[route];
  const [adminOpen, setAdminOpen] = useState(false);
  // While the tour points inside the sheet, its note must stay usable: no focus trap.
  const sheetModal = usePanelModal(adminOpen);
  const navigate = (path: RoutePath) => {
    setAdminOpen(false);
    goTo(path);
  };
  const warmLink = (event: SyntheticEvent) => {
    if (!(event.target instanceof Element)) return;
    const href = event.target.closest("a")?.getAttribute("href");
    if (href && isRoutePath(href)) {
      void prepareRouteData(href, canOpenRoute(href, me.roles));
      void prepareRouteComponent(href);
    }
  };
  return withFocus(
    <div
      onPointerOver={warmLink}
      onFocusCapture={warmLink}
      onPointerDown={warmLink}
      data-focus-layout={focus || undefined}
      className={cn(
        "flex h-dvh flex-col overflow-hidden",
        "lg:grid lg:grid-cols-[256px_minmax(0,1fr)]",
      )}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-marker focus:px-4 focus:py-2 focus:text-sm focus:font-medium"
      >
        跳到主要內容
      </a>

      <aside
        aria-label="入口導覽"
        inert={focus}
        aria-hidden={focus || undefined}
        className="hidden h-dvh flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex"
      >
        <div className="flex h-16 items-center justify-between gap-2 pr-2.5 pl-4">
          <NavAnchor path="/apps" goTo={navigate} current={false} className="rounded-md">
            <BrandLockup />
          </NavAnchor>
          <NotificationBell
            onOpen={() => navigate("/notifications")}
            current={route === "/notifications"}
          />
        </div>
        <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-4" aria-label="主要導覽">
          <SidebarGroup title="個人" items={memberNav} route={route} goTo={navigate} />
          {services && (
            <SidebarGroup title="實驗室服務" items={serviceItems} route={route} goTo={navigate} />
          )}
          {services && (
            <SidebarGroup
              title={bottomGroup.title}
              items={bottomGroup.items}
              route={route}
              goTo={navigate}
            />
          )}
        </nav>
        <div className="border-t border-sidebar-border p-3">
          <AccountMenu
            me={me}
            goTo={navigate}
            onSignOut={onSignOut}
            signingOut={signingOut}
            onOpenTour={onOpenTour}
          />
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:h-dvh">
        {/* iOS 26 blurs plain content at the top edge of an installed app; a sticky bar there is
            treated as the app's own toolbar instead (as on the website workspace). The inset
            padding covers layouts that run under the status bar. */}
        <header
          inert={focus}
          aria-hidden={focus || undefined}
          className="sticky top-0 z-30 flex h-[calc(3.5rem+env(safe-area-inset-top))] shrink-0 items-center gap-3 border-b border-border bg-background px-4 pt-[env(safe-area-inset-top)] lg:hidden"
        >
          {/* The brand on first-level pages; on a second-level page, the way back to its parent. */}
          <div className="relative mr-auto flex h-full min-w-0 flex-1 items-center">
            <AnimatePresence mode="popLayout" initial={false}>
              {parent ? (
                <motion.div
                  key="back"
                  initial={reduced ? false : { opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 12 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  <NavAnchor
                    path={parent}
                    goTo={navigate}
                    current={false}
                    className="-ml-2 flex h-10 items-center gap-0.5 rounded-full pr-3 pl-1 text-[15px] font-medium hover:bg-accent"
                  >
                    <ChevronLeft className="size-5" aria-hidden />
                    {routeLabel(parent)}
                  </NavAnchor>
                </motion.div>
              ) : (
                <motion.div
                  key="brand"
                  initial={reduced ? false : { opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  <NavAnchor path="/apps" goTo={navigate} current={false} className="rounded-md">
                    <BrandLockup />
                    <span className="sr-only">，回到應用列表</span>
                  </NavAnchor>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <NotificationBell
            onOpen={() => navigate("/notifications")}
            current={route === "/notifications"}
          />
          <AccountMenu
            me={me}
            goTo={navigate}
            onSignOut={onSignOut}
            signingOut={signingOut}
            onOpenTour={onOpenTour}
            compact
          />
        </header>
        {/* The only scroll container: bars stay put, and fitting pages do not scroll at all. */}
        <div
          id={SCROLL_ROOT_ID}
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [overflow-anchor:none]"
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
        route={route}
        goTo={navigate}
        isAdmin={isAdmin}
        services={services}
        onAdmin={() => setAdminOpen(true)}
      />
      {services && (
        <Sheet open={adminOpen} onOpenChange={setAdminOpen} modal={sheetModal}>
          <SheetContent
            side="bottom"
            data-tour="sheet"
            onInteractOutside={keepOpenForTour}
            // Opened by the tour: focus stays on its note rather than the sheet's close button.
            onOpenAutoFocus={(event) => !sheetModal && event.preventDefault()}
            showCloseButton={false}
            className="gap-0 rounded-t-[28px] border-0 px-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))]"
          >
            <div className="mx-auto mt-2.5 h-1 w-10 rounded-full bg-border" aria-hidden />
            <SheetClose
              aria-label="關閉"
              data-tour="sheet-close"
              className="absolute top-3 right-3 grid size-10 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </SheetClose>
            <SheetTitle className="sr-only">
              {isAdmin ? "實驗室服務與管理" : "實驗室服務"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              {isAdmin ? "實驗室服務與入口管理頁面" : "管理你建立的應用與路由"}
            </SheetDescription>
            {[{ title: "實驗室服務", items: serviceItems }, bottomGroup].map((group) => (
              <section
                key={group.title}
                aria-label={group.title}
                data-tour={group.title === "管理" ? "sheet-admin" : undefined}
              >
                <h2 className="px-2 pt-4 text-base font-semibold">{group.title}</h2>
                <ul className="mt-3 grid grid-cols-2 gap-2">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.path}>
                        <NavAnchor
                          path={item.path}
                          goTo={navigate}
                          current={sectionOf(route) === item.path}
                          tour={`sheet-${item.path.slice(1).replaceAll("/", "-")}`}
                          className="flex min-h-12 items-center gap-2.5 rounded-2xl bg-muted/70 px-3 text-sm font-medium aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground"
                        >
                          <Icon className="size-4 text-muted-foreground" aria-hidden />
                          <span className="truncate">{item.label}</span>
                        </NavAnchor>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </SheetContent>
        </Sheet>
      )}
    </div>,
  );
}
