import { scrollContentTo } from "@/lib/scroll-root";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { toast } from "sonner";
import { ApiError, getMe, logout } from "@/api/client";
import type { Me } from "@/api/contract";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { finishAuthPopup } from "@/features/auth/lib/auth-popup";
import { takeOAuthResult } from "@/features/auth/lib/oauth-result";
import { LoginPage } from "@/features/auth/pages/login-page";
import { EmailChangeConfirmPage } from "@/features/account/email/email-confirm-page";
import { ReauthProvider } from "@/features/account/reauth/reauth-context";
// A verification step reached from another app; most visits never see it.
const ReauthContinuePage = lazy(() =>
  import("@/features/account/reauth/reauth-continue-page").then((module) => ({
    default: module.ReauthContinuePage,
  })),
);
import { topicsFor, useTour } from "@/features/onboarding/launcher";
import type { TourLauncher } from "@/features/docs/tours";
// The tour's offer card and center load only when they are shown.
const TourOffer = lazy(() =>
  import("@/features/onboarding/tour-center").then((module) => ({ default: module.TourOffer })),
);
const TourCenter = lazy(() =>
  import("@/features/onboarding/tour-center").then((module) => ({ default: module.TourCenter })),
);
import { useDeviceSetup } from "@/features/device-setup/use-device-setup";
import { SignInApprovalHost } from "@/features/auth/device-approval/approval-host";
import { setupHoldsTour, useDeviceSetupLauncher } from "@/features/device-setup/launcher";
// 設定這台裝置 loads when it first opens.
// External people's pages load only for them.
const GuestSignInScreen = lazy(() =>
  import("@/features/guest-access/guest-sign-in-screen").then((module) => ({
    default: module.GuestSignInScreen,
  })),
);
const GuestLinkScreen = lazy(() =>
  import("@/features/guest-access/guest-link-screen").then((module) => ({
    default: module.GuestLinkScreen,
  })),
);
const GuestHome = lazy(() =>
  import("@/features/guest-access/guest-home").then((module) => ({ default: module.GuestHome })),
);
const DeviceSetupScreen = lazy(() =>
  import("@/features/device-setup/device-setup-screen").then((module) => ({
    default: module.DeviceSetupScreen,
  })),
);
import { useNotificationWorker } from "@/features/notifications/notification-bell";
import type { GuestMe } from "@/features/guest-access/client";
import { errorMessage } from "@/lib/errors";
import { safeReturnTo } from "@/lib/return-to";
import { hasNewRelease } from "@/lib/chunk-recovery";
import { queryClient, SESSION_EXPIRED } from "@/lib/query-client";
import { useEventStream } from "@/lib/realtime/use-realtime-event";
import { AppShell } from "./components/app-shell";
import { BrandMark } from "./components/brand-mark";
import { SsoContinue } from "./components/sso-continue";
import {
  canOpenRoute,
  canUseServices,
  currentRoute,
  LOCATION_CHANGED,
  PATH_CHANGED,
  redirectFor,
  routeLabel,
  routeOf,
  sectionOf,
  withQuery,
  type RoutePath,
} from "./routes";
import {
  contextOf,
  rememberContext,
  rememberedContext,
  switchTarget,
  trailFor,
  type ConsoleContext,
} from "./navigation";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { NavigateProvider } from "@/lib/navigate";
import { CommandPalette } from "./components/command-palette";
import { prepareRouteData } from "./route-data";
import { ViewTransition } from "@/components/view-transition";
import { RouteBoundary, RoutePending } from "./components/route-boundary";
import {
  AppsPage,
  MailboxLivePage,
  AccountSection,
  NasAdminPage,
  InboxPage,
  AnnouncementsPage,
  AdminTokensPage,
  SecuritySection,
  AuthenticatorPage,
  CliSection,
  DocsSection,
  UsersPage,
  CatalogPage,
  MailboxAdminPage,
  SystemPage,
  SyncPage,
  StatusPage,
  AuditPage,
  ConnectPage,
  ConsoleOverview,
  prepareRouteComponent,
} from "./route-components";

type Session =
  | { status: "loading" }
  | { status: "guest" }
  | { status: "ready"; me: Me }
  | { status: "error"; message: string };

// A GitHub / Discord popup's landing page reports to the app window and closes first.
finishAuthPopup();
// Read once, when the page loads after a GitHub / Discord round trip.
const oauthResult = takeOAuthResult();
let pendingOAuthNotice = oauthResult;

/** A continuation URL for the app that sent the visitor here, if it is one we trust. */
function continuation(): string | null {
  return safeReturnTo(
    new URLSearchParams(window.location.search).get("returnTo"),
    import.meta.env.VITE_OIDC_ISSUER_ORIGIN || "",
    import.meta.env.VITE_SAML_ISSUER_ORIGIN || "",
    window.location.origin,
  );
}

/** `/reauth?returnTo=…`: 確認是你本人 for a sign-in step, then back to it. */
const reauthPath = () => window.location.pathname === "/reauth";

function Screen({
  route,
  me,
  onLogout,
  onMeChanged,
  goTo,
  navigate,
  trail,
  tours,
}: {
  route: RoutePath;
  me: Me;
  /** 說明's 「帶我做一次」: the guided tour, one topic at a time. */
  tours: TourLauncher;
  /** Where the page sits in the current context, for pages that draw their own breadcrumbs. */
  trail: { label: string; href: string }[];
  onLogout: () => void;
  onMeChanged: () => Promise<void>;
  goTo: (path: RoutePath) => void;
  /** Any dashboard path, including a section's own sub-pages. */
  navigate: (path: string) => void;
}) {
  if (!canOpenRoute(route, me.roles))
    return (
      <div className="flex flex-col items-center rounded-2xl border border-border bg-card px-6 py-14 text-center">
        <span className="mb-3 grid size-11 place-items-center rounded-full bg-warning-soft text-warning">
          <ShieldAlert className="size-5" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold">無法存取此頁</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">這個頁面只有管理員可以開啟。</p>
        <a
          href="/"
          className="mt-4 text-sm font-medium text-link underline-offset-4 hover:underline"
        >
          回到我的工作區
        </a>
      </div>
    );
  switch (route) {
    case "/":
      return <AppsPage services={canUseServices(me.roles)} />;
    case "/admin":
      return <ConsoleOverview />;
    case "/mailbox":
      return <MailboxLivePage />;
    // One element per section, so moving between its tabs keeps it mounted.
    case "/account":
    case "/account/nas":
    case "/account/notifications":
      return <AccountSection route={route} me={me} onMeChanged={onMeChanged} />;
    case "/notifications":
      return <InboxPage me={me} navigate={navigate} />;
    case "/announcements":
      return <AnnouncementsPage me={me} navigate={navigate} />;
    case "/admin/nas":
      return <NasAdminPage currentUserId={me.id} />;
    case "/admin/tokens":
      return <AdminTokensPage />;
    case "/security":
    case "/security/passkeys":
    case "/security/authenticator":
    case "/security/linked":
    case "/security/sessions":
    case "/security/tokens":
    case "/security/devices":
      return <SecuritySection route={route} me={me} onLogout={onLogout} />;
    case "/cli":
    case "/cli/devices":
      return <CliSection route={route} />;
    case "/admin/users":
      return <UsersPage currentUserId={me.id} onMeChanged={onMeChanged} />;
    case "/admin/apps":
    case "/services/apps":
      return (
        <CatalogPage
          base={route}
          goTo={goTo}
          viewer={{
            id: me.id,
            username: me.username,
            isAdmin: me.roles.includes("admin"),
            roles: me.roles,
          }}
        />
      );
    case "/admin/mailboxes":
      return <MailboxAdminPage />;
    case "/admin/system":
      return <SystemPage goTo={goTo} />;
    case "/admin/sync":
      return <SyncPage />;
    case "/status":
      return <StatusPage isAdmin={me.roles.includes("admin")} trail={trail} />;
    case "/admin/audit":
      return <AuditPage />;
    case "/docs":
      return <DocsSection tours={tours} />;
    case "/connect":
      return <ConnectPage me={me} />;
    case "/admin/connect":
      return <ConnectPage me={me} scope="console" />;
  }
}

/** Pages that draw their own header with breadcrumbs (the rest get the shell's trail). */
const ownHeader = new Set<RoutePath>([
  "/docs",
  "/admin",
  "/connect",
  "/admin/connect",
  "/account",
  "/account/nas",
  "/account/notifications",
  "/notifications",
  "/announcements",
  "/security",
  "/security/passkeys",
  "/security/authenticator",
  "/security/linked",
  "/security/sessions",
  "/security/tokens",
  "/security/devices",
  "/cli",
  "/cli/devices",
  "/admin/tokens",
  "/services/apps",
  "/admin/apps",
  "/admin/users",
  "/admin/audit",
  "/admin/mailboxes",
  "/admin/nas",
  "/admin/sync",
  "/admin/system",
  "/status",
]);

/** Applies the console split's moved paths in place; true when the URL changed. */
function applyRedirect(roles: readonly string[]): boolean {
  const target = redirectFor(window.location.pathname, roles);
  if (!target) return false;
  window.history.replaceState(
    window.history.state,
    "",
    withQuery(target, window.location.search.slice(1)),
  );
  return true;
}

function Dashboard({
  me,
  onLogout,
  onMeChanged,
}: {
  me: Me;
  onLogout: () => void;
  onMeChanged: () => Promise<void>;
}) {
  const isAdmin = me.roles.includes("admin");
  useEffect(() => {
    // Once per page load, even when React re-runs effects in development.
    const notice = pendingOAuthNotice;
    pendingOAuthNotice = null;
    if (notice?.kind === "linked") toast.success("已連結帳號，之後可以用它登入。");
    else if (notice?.kind === "error") toast.error(notice.message);
  }, []);
  const [route, setRoute] = useState<RoutePath>(() => {
    applyRedirect(me.roles);
    return currentRoute();
  });
  // The context last used (admins): shared pages stay in it, and the home page opens it.
  const [remembered, setRemembered] = useState<ConsoleContext>(() =>
    isAdmin ? contextOf(route, rememberedContext()) : "workspace",
  );
  const [pathname, setPathname] = useState(() => window.location.pathname);
  /** Shows a page; one that belongs to one context makes that the remembered context. */
  function enter(next: RoutePath) {
    setRoute(next);
    if (!isAdmin) return;
    setRemembered((previous) => {
      const own = contextOf(next, previous);
      if (own !== previous) rememberContext(own);
      return own;
    });
  }
  const context = isAdmin ? contextOf(route, remembered) : "workspace";
  const trail = trailFor(route, context);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const returnTo = continuation();

  // Follow the URL: browser back/forward, and sections moving between their own pages.
  useEffect(() => {
    const onPopState = () => {
      applyRedirect(me.roles);
      const next = currentRoute();
      void prepareRouteData(next, canOpenRoute(next, me.roles));
      void prepareRouteComponent(next);
      enter(next);
      setPathname(window.location.pathname);
    };
    const onPath = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    window.addEventListener(PATH_CHANGED, onPath);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener(PATH_CHANGED, onPath);
    };
    // `enter` only calls state setters; the listener follows the roles.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [me.roles]);
  useEffect(() => {
    document.title = `${routeLabel(route)} · HsuLab`;
  }, [route]);
  // ⌘K / Ctrl K opens the palette from anywhere (not over a ceremony, which owns the keys).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (document.querySelector("[data-focus-layout]")) return;
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** Any dashboard path, including a section's own sub-pages and a query. */
  function navigate(href: string) {
    // After a release, the page change itself loads the new build.
    if (hasNewRelease()) return window.location.assign(href);
    const [path = "/", query = ""] = href.split("?");
    const target = withQuery(redirectFor(path, me.roles) ?? path, query);
    const next = routeOf(target.split("?")[0]!);
    // A tab of the same section keeps focus where it is (on the tab).
    const changed = sectionOf(next) !== sectionOf(route);
    // Begin the shared read immediately, without delaying the page's existing entrance.
    void prepareRouteData(next, canOpenRoute(next, me.roles));
    void prepareRouteComponent(next);
    if (window.location.pathname + window.location.search !== target)
      window.history.pushState(null, "", target);
    enter(next);
    setPathname(window.location.pathname);
    window.dispatchEvent(new Event(LOCATION_CHANGED));
    scrollContentTo(0);
    if (changed) document.getElementById("main-content")?.focus();
  }
  const goTo = (path: RoutePath) => navigate(path);
  function switchContext(to: ConsoleContext) {
    rememberContext(to);
    setRemembered(to);
    navigate(switchTarget(window.location.pathname, to));
  }
  // 設定這台裝置 comes first on a new device; the tour's offer waits for it to close.
  const setup = useDeviceSetup();
  // Not offered while an app's sign-in is waiting to continue.
  const tour = useTour({ me, navigate, autoOffer: returnTo === null && !setupHoldsTour(setup) });
  const docTours: TourLauncher = {
    available: (id) => topicsFor(me).some((topic) => topic.id === id),
    label: (id) => topicsFor(me).find((topic) => topic.id === id)?.label ?? id,
    start: (id) => void tour.start([id]),
  };
  useDeviceSetupLauncher(setup, returnTo !== null || tour.running || tour.centerOpen);
  // Mounted from the first opening on, so closing keeps the dialog's own close.
  const [setupUsed, setSetupUsed] = useState(false);
  if (setup.open && !setupUsed) setSetupUsed(true);
  // Mounted from the first opening on, so closing keeps the dialog's exit animation.
  const [centerUsed, setCenterUsed] = useState(false);
  if (tour.centerOpen && !centerUsed) setCenterUsed(true);
  useNotificationWorker(navigate);
  useEventStream();

  async function signOut() {
    setSigningOut(true);
    try {
      await logout();
      onLogout();
    } catch (failure) {
      toast.error(errorMessage(failure, "登出失敗，請稍後重試。"));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <NavigateProvider navigate={navigate}>
      <ReauthProvider userId={me.id}>
        <AppShell
          me={me}
          route={route}
          pathname={pathname}
          context={context}
          // Pages with their own header show their parent as a back link already: the phone's
          // top bar does not repeat it.
          trail={ownHeader.has(route) ? trail.slice(0, 2) : trail}
          navigate={navigate}
          onSwitchContext={switchContext}
          onOpenPalette={() => setPaletteOpen(true)}
          onSignOut={() => void signOut()}
          signingOut={signingOut}
          onOpenTour={tour.openCenter}
        >
          {returnTo && <SsoContinue href={returnTo} />}
          <ViewTransition
            viewKey={sectionOf(route)}
            depth={Math.max(trail.length - 2, 0)}
            viewportFixed={route === "/mailbox"}
            className={wideRoutes.has(route) ? undefined : "max-w-3xl"}
          >
            {/* Wide screens: where the page sits; phones show its parent in the top bar. */}
            {!ownHeader.has(route) && trail.length > 1 && route !== "/mailbox" && (
              <Breadcrumbs items={trail} className="hidden sm:block" />
            )}
            <RouteBoundary key={sectionOf(route)}>
              <Suspense fallback={<RoutePending route={route} />}>
                <Screen
                  route={route}
                  me={me}
                  onLogout={onLogout}
                  goTo={goTo}
                  navigate={navigate}
                  onMeChanged={onMeChanged}
                  trail={trail}
                  tours={docTours}
                />
              </Suspense>
            </RouteBoundary>
          </ViewTransition>
        </AppShell>
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          me={me}
          context={context}
          navigate={navigate}
        />
        <AnimatePresence>
          {tour.offer && (
            <Suspense key="tour-offer" fallback={null}>
              <TourOffer
                me={me}
                onStart={() => tour.start()}
                onPick={tour.openCenter}
                onDismiss={tour.dismissOffer}
              />
            </Suspense>
          )}
        </AnimatePresence>
        {!me.recoveryRequired && <SignInApprovalHost />}
        {setupUsed && (
          <Suspense fallback={null}>
            <DeviceSetupScreen setup={setup} />
          </Suspense>
        )}
        {centerUsed && (
          <Suspense fallback={null}>
            <TourCenter
              me={me}
              open={tour.centerOpen}
              memory={tour.memory}
              onClose={tour.closeCenter}
              onStart={tour.start}
              onResume={tour.resume}
              goTo={goTo}
            />
          </Suspense>
        )}
      </ReauthProvider>
    </NavigateProvider>
  );
}

/** Lists and tables that use the whole width; every other page is a centered column. */
const wideRoutes = new Set<RoutePath>([
  "/admin",
  "/mailbox",
  "/status",
  "/admin/audit",
  "/cli",
  "/cli/devices",
  "/docs",
]);

function CenteredScreen({ children }: { children: ReactNode }) {
  return <div className="grid min-h-dvh place-items-center px-6">{children}</div>;
}

export function App() {
  const [session, setSession] = useState<Session>({ status: "loading" });
  /** The external person signed in on this browser: undefined while unknown, null for none. */
  const [guestMe, setGuestMe] = useState<GuestMe | null | undefined>(undefined);
  const [wantsMemberLogin, setWantsMemberLogin] = useState(false);
  const [revision, setRevision] = useState(0);
  // Signed out here: the sign-in page says so, instead of looking like nothing happened.
  const [signedOut, setSignedOut] = useState(false);
  function endSession() {
    queryClient.clear();
    setSession({ status: "guest" });
  }
  function signedOutHere() {
    setSignedOut(true);
    endSession();
  }
  async function refreshMe() {
    const me = await getMe();
    setSession((current) =>
      current.status === "ready" && current.me.id === me.id ? { ...current, me } : current,
    );
  }
  useEffect(() => {
    // Any query or action that finds the central session ended lands here once: private data
    // is already cleared; show sign-in and say why (only if someone was signed in).
    const expired = () =>
      setSession((current) => {
        if (current.status === "ready")
          toast.info("登入已結束，請重新登入。", {
            id: "session-ended",
            description: "可能已逾期、在其他裝置登出，或帳號狀態已變更。",
          });
        return { status: "guest" };
      });
    window.addEventListener(SESSION_EXPIRED, expired);
    return () => window.removeEventListener(SESSION_EXPIRED, expired);
  }, []);
  useEffect(() => {
    if (session.status !== "ready") document.title = "單一入口 · HsuLab";
    // The sign-in Passkey also authorized this browser to sign (PROTOCOL.md 12.3): hand its
    // delegation to Connect once. Connect may be away; signing tries again later.
    if (session.status === "ready") {
      void import("@/features/connect/session/binding")
        .then(({ registerSessionKey }) => registerSessionKey())
        .catch(() => undefined);
      // Push to this browser is tied to its session, so its own requests skip it.
      void import("@/features/notifications/push")
        .then(({ refreshPushHere }) => refreshPushHere())
        .catch(() => undefined);
    }
  }, [session.status]);
  useEffect(() => {
    const controller = new AbortController();
    getMe(controller.signal)
      .then((me) => {
        if (controller.signal.aborted) return;
        // An existing central session also resumes an app's trusted sign-in transaction.
        const next = continuation();
        // Re-verification stays here until it succeeds; it then continues on its own.
        if (next && !me.recoveryRequired && !reauthPath()) return window.location.assign(next);
        setSession({ status: "ready", me });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) endSession();
        else
          setSession({
            status: "error",
            message: errorMessage(error, "入口服務暫時無法連線。"),
          });
      });
    return () => controller.abort();
  }, [revision]);

  // Signed out of Portal: an external person signed in on this browser sees only their own page.
  useEffect(() => {
    if (session.status !== "guest" || guestMe !== undefined) return;
    void import("@/features/guest-access/client").then(({ guestApi }) =>
      guestApi.me().then((answer) => setGuestMe(answer.ok ? answer.data : null)),
    );
  }, [session.status, guestMe]);

  let screen: ReactNode;
  const path = window.location.pathname;
  // A confirmation link from an email: the same page signed in or not.
  if (path === "/email-change") screen = <EmailChangeConfirmPage />;
  // External people signing in to a routed app, and the link in their email.
  else if (path === "/gateway/sign-in" || path.startsWith("/g/l/"))
    screen = (
      <Suspense fallback={null}>
        {path === "/gateway/sign-in" ? (
          <GuestSignInScreen />
        ) : (
          <GuestLinkScreen token={path.slice("/g/l/".length)} />
        )}
      </Suspense>
    );
  else if (session.status === "loading")
    screen = (
      <CenteredScreen>
        <output className="flex flex-col items-center gap-4 text-sm text-muted-foreground">
          <BrandMark className="size-11" />
          正在確認登入狀態…
        </output>
      </CenteredScreen>
    );
  else if (session.status === "error")
    screen = (
      <CenteredScreen>
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 text-center">
          <BrandMark className="mx-auto size-11" />
          <h1 className="mt-5 text-xl font-semibold">暫時無法開啟入口</h1>
          <p role="alert" className="mt-2 text-sm leading-6 text-muted-foreground">
            {session.message}
          </p>
          <Button
            className="mt-6 rounded-full"
            onClick={() => {
              setSession({ status: "loading" });
              setRevision((value) => value + 1);
            }}
          >
            <RefreshCw />
            重新連線
          </Button>
        </div>
      </CenteredScreen>
    );
  else if (session.status === "guest" && guestMe && !wantsMemberLogin)
    screen = (
      <Suspense fallback={null}>
        <GuestHome
          me={guestMe}
          onSignedOut={() => {
            setGuestMe(null);
            setWantsMemberLogin(true);
          }}
        />
      </Suspense>
    );
  else if (session.status === "guest" && guestMe === undefined) screen = null;
  else if (session.status === "guest")
    screen = (
      <LoginPage
        returnTo={continuation()}
        initialError={oauthResult?.kind === "error" ? oauthResult.message : undefined}
        initialNotice={signedOut ? "已登出。" : undefined}
        needsSecondStep={oauthResult?.kind === "second-step"}
        onAuthenticated={(me) => {
          // Signed in on behalf of an app: go straight back to its (validated) sign-in step.
          const next = continuation();
          if (next && !me.recoveryRequired) window.location.assign(next);
          else {
            queryClient.clear();
            setSignedOut(false);
            setSession({ status: "ready", me });
          }
        }}
      />
    );
  else if (session.me.recoveryRequired)
    screen = (
      <CenteredScreen>
        <ReauthProvider userId={session.me.id}>
          <div className="w-full max-w-xl py-8">
            <output className="mb-5 block rounded-2xl border border-border bg-card p-4 text-sm leading-6">
              管理員重設了你的驗證器。重新設定並保存復原碼後，再登入一次。
            </output>
            <Suspense fallback={<RoutePending route="/security/authenticator" />}>
              <AuthenticatorPage
                recovery
                onRecovered={async () => {
                  await logout();
                  endSession();
                }}
              />
            </Suspense>
            <Button
              className="mt-5 rounded-full"
              variant="ghost"
              onClick={() =>
                void logout()
                  .then(endSession)
                  .catch((failure: unknown) =>
                    toast.error(errorMessage(failure, "登出失敗，請稍後重試。")),
                  )
              }
            >
              登出
            </Button>
          </div>
        </ReauthProvider>
      </CenteredScreen>
    );
  else if (reauthPath() && continuation())
    screen = (
      <CenteredScreen>
        <Suspense fallback={null}>
          <ReauthContinuePage userId={session.me.id} returnTo={continuation()!} />
        </Suspense>
      </CenteredScreen>
    );
  else screen = <Dashboard me={session.me} onLogout={signedOutHere} onMeChanged={refreshMe} />;

  return (
    <TooltipProvider delayDuration={200}>
      {screen}
      <Toaster position="top-center" />
    </TooltipProvider>
  );
}
