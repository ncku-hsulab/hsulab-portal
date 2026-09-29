import { RefreshCw, ShieldAlert } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ApiError, getMe, logout } from "@/api/client";
import type { Me } from "@/api/contract";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { takeOAuthResult } from "@/features/auth/lib/oauth-result";
import { LoginPage } from "@/features/auth/pages/login-page";
import { AccountPage } from "@/features/account/pages/account-page";
import { SecurityPage } from "@/features/account/pages/security-page";
import { AppsPage } from "@/features/apps/pages/apps-page";
import { ApplicationsPage } from "@/features/applications/pages/applications-page";
import { AuditPage } from "@/features/operations/pages/audit-page";
import { InfraPage } from "@/features/operations/pages/infra-page";
import { StatusPage } from "@/features/operations/pages/status-page";
import { SyncPage } from "@/features/operations/pages/sync-page";
import { RoutePlannerPage } from "@/features/route-planner/pages/route-planner-page";
import { UsersPage } from "@/features/users/pages/users-page";
import { errorMessage } from "@/lib/errors";
import { safeReturnTo } from "@/lib/return-to";
import { AppShell } from "./components/app-shell";
import { BrandMark } from "./components/brand-mark";
import { SsoContinue } from "./components/sso-continue";
import { currentRoute, routeLabel, type RoutePath } from "./routes";

type Session =
  | { status: "loading" }
  | { status: "guest" }
  | { status: "ready"; me: Me }
  | { status: "error"; message: string };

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

function Screen({ route, me, onLogout }: { route: RoutePath; me: Me; onLogout: () => void }) {
  if (route.startsWith("/admin/") && !me.roles.includes("admin"))
    return (
      <div className="flex flex-col items-center rounded-2xl border border-border bg-card px-6 py-14 text-center">
        <span className="mb-3 grid size-11 place-items-center rounded-full bg-warning-soft text-warning">
          <ShieldAlert className="size-5" aria-hidden />
        </span>
        <h1 className="text-xl font-semibold">無法存取此頁</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">目前帳號沒有管理角色。</p>
      </div>
    );
  switch (route) {
    case "/account":
      return <AccountPage me={me} />;
    case "/security":
      return <SecurityPage onLogout={onLogout} />;
    case "/admin/users":
      return <UsersPage currentUserId={me.id} />;
    case "/admin/apps":
      return <ApplicationsPage />;
    case "/admin/routes":
      return <RoutePlannerPage />;
    case "/admin/sync":
      return <SyncPage />;
    case "/admin/infra":
      return <InfraPage />;
    case "/admin/status":
      return <StatusPage />;
    case "/admin/audit":
      return <AuditPage />;
    default:
      return <AppsPage />;
  }
}

function Dashboard({ me, onLogout }: { me: Me; onLogout: () => void }) {
  const reduced = useReducedMotion();
  useEffect(() => {
    // Once per page load, even when React re-runs effects in development.
    const notice = pendingOAuthNotice;
    pendingOAuthNotice = null;
    if (notice?.kind === "linked") toast.success("已連結帳號，之後可以用它登入。");
    else if (notice?.kind === "error") toast.error(notice.message);
  }, []);
  const [route, setRoute] = useState<RoutePath>(currentRoute);
  const [signingOut, setSigningOut] = useState(false);
  const returnTo = continuation();

  useEffect(() => {
    const onPopState = () => setRoute(currentRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(() => {
    document.title = `${routeLabel(route)} · HsuLab`;
  }, [route]);

  function goTo(next: RoutePath) {
    if (window.location.pathname !== next) window.history.pushState(null, "", next);
    setRoute(next);
    window.scrollTo({ top: 0, behavior: "instant" });
    document.getElementById("main-content")?.focus();
  }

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
    <AppShell
      me={me}
      route={route}
      goTo={goTo}
      onSignOut={() => void signOut()}
      signingOut={signingOut}
    >
      {returnTo && <SsoContinue href={returnTo} />}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={route}
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: { duration: 0.08 } }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        >
          <Screen route={route} me={me} onLogout={onLogout} />
        </motion.div>
      </AnimatePresence>
    </AppShell>
  );
}

function CenteredScreen({ children }: { children: ReactNode }) {
  return <div className="grid min-h-dvh place-items-center px-6">{children}</div>;
}

export function App() {
  const [session, setSession] = useState<Session>({ status: "loading" });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (session.status !== "ready") document.title = "單一入口 · HsuLab";
  }, [session.status]);
  useEffect(() => {
    const controller = new AbortController();
    getMe(controller.signal)
      .then((me) => {
        if (controller.signal.aborted) return;
        // Signed in through GitHub / Discord for a waiting app: continue straight to it.
        const next = oauthResult?.kind === "signed-in" ? continuation() : null;
        if (next) return window.location.assign(next);
        setSession({ status: "ready", me });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) setSession({ status: "guest" });
        else
          setSession({
            status: "error",
            message: errorMessage(error, "入口服務暫時無法連線。"),
          });
      });
    return () => controller.abort();
  }, [revision]);

  let screen: ReactNode;
  if (session.status === "loading")
    screen = (
      <CenteredScreen>
        <output className="flex flex-col items-center gap-4 text-sm text-muted-foreground">
          <BrandMark className="size-11 animate-pulse rounded-xl text-base" />
          正在確認登入狀態…
        </output>
      </CenteredScreen>
    );
  else if (session.status === "error")
    screen = (
      <CenteredScreen>
        <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-8 text-center">
          <BrandMark className="mx-auto size-11 rounded-xl text-base" />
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
  else if (session.status === "guest")
    screen = (
      <LoginPage
        continuing={continuation() !== null}
        initialError={oauthResult?.kind === "error" ? oauthResult.message : undefined}
        onAuthenticated={(me) => {
          // Signed in on behalf of an app: go straight back to its (validated) sign-in step.
          const next = continuation();
          if (next) window.location.assign(next);
          else setSession({ status: "ready", me });
        }}
      />
    );
  else screen = <Dashboard me={session.me} onLogout={() => setSession({ status: "guest" })} />;

  return (
    <TooltipProvider delayDuration={200}>
      {screen}
      <Toaster position="top-center" />
    </TooltipProvider>
  );
}
