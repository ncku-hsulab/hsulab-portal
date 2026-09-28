import {
  Activity,
  AppWindow,
  ArrowRight,
  ChevronRight,
  ClipboardList,
  FolderKanban,
  Fingerprint,
  LayoutGrid,
  LogOut,
  Menu,
  Network,
  Shield,
  UsersRound,
  X,
} from "lucide-react";
import { useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { ApiError, getMe, logout, startEmailLogin, verifyEmailLogin } from "./api/client";
import type { Me } from "./api/contract";
import { AccountPage, SecurityPage } from "./pages/AccountPages";
import { AdminUsersPage } from "./pages/AdminUsersPage";
import { AuditPage, InfraPage, StatusPage, SyncPage } from "./pages/AdminOpsPages";
import { AdminAppsPage } from "./pages/AdminAppsPage";
import { RoutePlannerPage } from "./pages/RoutePlannerPage";
import { AppsPage } from "./pages/AppsPage";
import { loginWithPasskey, passkeyError } from "./passkeys";
import { safeReturnTo } from "./returnTo";
import { ActionButton } from "./ui";

type Route =
  | "/apps"
  | "/account"
  | "/security"
  | "/admin/users"
  | "/admin/apps"
  | "/admin/routes"
  | "/admin/sync"
  | "/admin/infra"
  | "/admin/status"
  | "/admin/audit";
type Session =
  | { status: "loading" }
  | { status: "guest" }
  | { status: "ready"; me: Me }
  | { status: "error"; message: string };

const memberNav = [
  { path: "/apps", label: "我的應用", icon: LayoutGrid },
  { path: "/account", label: "我的帳號", icon: UsersRound },
  { path: "/security", label: "帳號安全", icon: Shield },
] as const;
const adminNav = [
  { path: "/admin/users", label: "帳號與角色", icon: UsersRound },
  { path: "/admin/apps", label: "應用目錄", icon: AppWindow },
  { path: "/admin/routes", label: "路由草稿", icon: Network },
  { path: "/admin/sync", label: "同步中心", icon: Activity },
  { path: "/admin/infra", label: "基礎設施", icon: Network },
  { path: "/admin/status", label: "服務狀態", icon: FolderKanban },
  { path: "/admin/audit", label: "稽核紀錄", icon: ClipboardList },
] as const;

function currentRoute(): Route {
  const paths = [...memberNav, ...adminNav].map((item) => item.path);
  return paths.find((path) => path === window.location.pathname) ?? "/apps";
}

function Login({ onAuthenticated }: { onAuthenticated: (me: Me) => void }) {
  const [identity, setIdentity] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"identity" | "code">("identity");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if (step === "identity") {
        await startEmailLogin(identity.trim());
        setStep("code");
        setMessage("若帳號可使用電子郵件登入，驗證碼將寄送至已登記的信箱。");
      } else {
        onAuthenticated(await verifyEmailLogin(identity.trim(), code));
      }
    } catch (error) {
      setMessage(
        error instanceof ApiError && error.status === 401
          ? "驗證碼無效或已過期，請重新確認。"
          : error instanceof Error
            ? error.message
            : "登入暫時無法完成。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function passkeyLogin() {
    setBusy(true);
    setMessage("");
    try {
      onAuthenticated(await loginWithPasskey());
    } catch (error) {
      setMessage(passkeyError(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col bg-paper px-6 py-7 sm:px-10 sm:py-10">
      <div className="text-sm font-bold tracking-[0.04em] text-ink">
        HSULAB <span className="ml-2 font-normal tracking-normal text-muted">單一入口</span>
      </div>
      <section className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center py-14 sm:py-20">
        <h1 className="text-[2rem] font-semibold tracking-tight">登入</h1>
        <p className="mt-2 text-sm text-muted">使用 Passkey 或電子郵件驗證碼。</p>
        {step === "identity" && (
          <button
            type="button"
            onClick={passkeyLogin}
            disabled={busy}
            className="mt-9 flex min-h-12 w-full items-center justify-center gap-3 rounded-lg bg-forest px-5 text-sm font-semibold text-white hover:bg-[#314536] disabled:opacity-50"
          >
            <Fingerprint size={19} aria-hidden="true" />
            使用 Passkey 登入
          </button>
        )}
        {step === "identity" && (
          <div className="mt-7 flex items-center gap-4 text-xs text-muted">
            <span className="h-px flex-1 bg-line" />
            <span>或使用電子郵件</span>
            <span className="h-px flex-1 bg-line" />
          </div>
        )}
        <form onSubmit={submit} className="mt-7 space-y-5">
          {step === "identity" ? (
            <label className="block text-sm font-semibold">
              帳號或電子郵件
              <input
                required
                minLength={2}
                maxLength={254}
                value={identity}
                onChange={(event) => setIdentity(event.target.value)}
                autoComplete="username"
                placeholder="name@example.com"
                className="mt-2 w-full rounded-lg border border-line bg-surface px-4 py-3.5 text-sm focus:border-[#8aad59]"
              />
            </label>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted text-sm">
                  驗證帳號：<strong className="text-ink">{identity}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStep("identity");
                    setCode("");
                    setMessage("");
                  }}
                  className="text-sm font-medium text-[#355b3c] hover:underline"
                >
                  更換
                </button>
              </div>
              <label className="block text-sm font-semibold">
                8 位數驗證碼
                <input
                  required
                  inputMode="numeric"
                  pattern="[0-9]{8}"
                  minLength={8}
                  maxLength={8}
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder="00000000"
                  className="mt-2 w-full rounded-lg border border-line bg-surface px-4 py-3.5 font-mono text-xl tracking-[0.25em] focus:border-[#8aad59]"
                />
              </label>
            </>
          )}
          {message && (
            <output className="block rounded-lg bg-[#e4e8dd] px-4 py-3 text-sm leading-6 text-ink">
              {message}
            </output>
          )}
          <button
            type="submit"
            disabled={busy}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-forest px-5 text-sm font-semibold text-white transition-colors hover:bg-[#314536] disabled:opacity-50"
          >
            {busy ? "處理中…" : step === "identity" ? "寄送驗證碼" : "完成登入"}
            <ArrowRight size={17} aria-hidden="true" />
          </button>
        </form>
        {step === "code" && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await startEmailLogin(identity.trim());
                setMessage("若可重新寄送，驗證碼將寄至已登記信箱；伺服器可能有冷卻時間。");
              } catch (error) {
                setMessage(error instanceof Error ? error.message : "目前無法重新寄送。");
              } finally {
                setBusy(false);
              }
            }}
            className="mt-5 text-sm text-muted underline-offset-4 hover:underline disabled:opacity-50"
          >
            重新寄送驗證碼
          </button>
        )}
        {step === "identity" && (
          <p className="mt-9 text-xs text-muted">首次使用 Passkey？請先用電子郵件登入後註冊。</p>
        )}
      </section>
      <p className="text-xs text-muted">HsuLab</p>
    </main>
  );
}

function NavLinks({
  route,
  goTo,
  isAdmin,
}: {
  route: Route;
  goTo: (route: Route) => void;
  isAdmin: boolean;
}) {
  function link(path: Route, label: string, Icon: typeof LayoutGrid) {
    function click(event: MouseEvent<HTMLAnchorElement>) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      goTo(path);
    }
    return (
      <a
        key={path}
        href={path}
        onClick={click}
        aria-current={route === path ? "page" : undefined}
        className={`flex min-h-10 items-center gap-3 rounded-md px-3 text-sm transition-colors ${route === path ? "bg-[#d9e1d4] font-semibold text-ink" : "text-muted hover:bg-[#e4e9e0] hover:text-ink"}`}
      >
        <Icon size={17} strokeWidth={1.8} aria-hidden="true" />
        {label}
        {route === path && <ChevronRight className="ml-auto" size={14} aria-hidden="true" />}
      </a>
    );
  }
  return (
    <>
      <div>
        <p className="mb-2 px-3 text-xs font-medium text-muted">個人</p>
        <div className="space-y-1">
          {memberNav.map((item) => link(item.path, item.label, item.icon))}
        </div>
      </div>
      {isAdmin && (
        <div className="mt-9">
          <p className="mb-2 px-3 text-xs font-medium text-muted">管理</p>
          <div className="space-y-1">
            {adminNav.map((item) => link(item.path, item.label, item.icon))}
          </div>
        </div>
      )}
    </>
  );
}

function Screen({
  route,
  me,
  onLogout,
}: {
  route: Route;
  me: Me;
  onLogout: () => void;
}): ReactNode {
  if (route.startsWith("/admin/") && !me.roles.includes("admin"))
    return (
      <div className="rounded-lg bg-surface p-8">
        <h1 className="text-2xl font-semibold">無法存取此頁</h1>
        <p className="text-muted mt-3 text-sm">目前帳號沒有管理角色。</p>
      </div>
    );
  switch (route) {
    case "/account":
      return <AccountPage me={me} />;
    case "/security":
      return <SecurityPage onLogout={onLogout} />;
    case "/admin/users":
      return <AdminUsersPage currentUserId={me.id} />;
    case "/admin/apps":
      return <AdminAppsPage />;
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
  const [route, setRoute] = useState<Route>(currentRoute);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const returnTo = safeReturnTo(
    new URLSearchParams(window.location.search).get("returnTo"),
    import.meta.env.VITE_OIDC_ISSUER_ORIGIN || "",
    import.meta.env.VITE_SAML_ISSUER_ORIGIN || "",
    window.location.origin,
  );
  useEffect(() => {
    const onPopState = () => setRoute(currentRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(() => {
    const page = [...memberNav, ...adminNav].find((item) => item.path === route)?.label;
    document.title = `${page ?? "單一入口"} · HsuLab`;
  }, [route]);
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  function goTo(next: Route) {
    if (window.location.pathname !== next) window.history.pushState(null, "", next);
    setRoute(next);
    setMobileOpen(false);
    window.scrollTo({ top: 0, behavior: "instant" });
    document.getElementById("main-content")?.focus();
  }

  async function signOut() {
    setBusy(true);
    setError("");
    try {
      await logout();
      onLogout();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "登出失敗，請稍後重試。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[236px_minmax(0,1fr)]">
      <a
        href="#main-content"
        className="sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:not-sr-only focus:rounded-lg focus:bg-lime focus:px-4 focus:py-3"
      >
        跳至主要內容
      </a>
      <aside className="hidden border-r border-line bg-[#e9ece5] lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:p-5">
        <div className="mb-12 px-3 pt-3 text-sm font-bold tracking-[0.04em] text-ink">
          HSULAB <span className="ml-1 font-normal tracking-normal text-muted">單一入口</span>
        </div>
        <nav aria-label="主要導覽" className="min-h-0 flex-1 overflow-y-auto">
          <NavLinks route={route} goTo={goTo} isAdmin={me.roles.includes("admin")} />
        </nav>
        <div className="mt-5 border-t border-line pt-5">
          <p className="truncate px-3 text-sm font-semibold">{me.displayName}</p>
          <p className="truncate px-3 pt-1 text-xs text-muted">{me.email}</p>
          <button
            type="button"
            onClick={signOut}
            disabled={busy}
            className="mt-4 flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-sm text-muted hover:bg-[#dce3d9] hover:text-ink disabled:opacity-50"
          >
            <LogOut size={17} aria-hidden="true" />
            {busy ? "登出中…" : "登出"}
          </button>
          {error && (
            <p role="alert" className="mt-2 px-3 text-xs text-[#9c4734]">
              {error}
            </p>
          )}
        </div>
      </aside>
      <div className="min-w-0">
        <header className="relative z-20 flex items-center justify-between border-b border-line bg-[#e9ece5] px-5 py-4 text-ink lg:hidden">
          <span className="text-sm font-bold tracking-[0.04em]">
            HSULAB <span className="ml-1 font-normal tracking-normal text-muted">單一入口</span>
          </span>
          <button
            type="button"
            aria-label={mobileOpen ? "關閉選單" : "開啟選單"}
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav"
            onClick={() => setMobileOpen((value) => !value)}
            className="rounded-lg p-2 hover:bg-[#dce3d9]"
          >
            {mobileOpen ? (
              <X size={22} aria-hidden="true" />
            ) : (
              <Menu size={22} aria-hidden="true" />
            )}
          </button>
        </header>
        {mobileOpen && (
          <nav
            id="mobile-nav"
            aria-label="行動裝置導覽"
            className="relative z-10 border-b border-line bg-[#e9ece5] px-5 pb-6 text-ink lg:hidden"
          >
            <NavLinks route={route} goTo={goTo} isAdmin={me.roles.includes("admin")} />
            <div className="mt-6 border-t border-line pt-4">
              <p className="px-3 text-sm">{me.displayName}</p>
              <button
                type="button"
                onClick={signOut}
                disabled={busy}
                className="mt-2 flex min-h-10 items-center gap-3 px-3 text-sm text-muted"
              >
                <LogOut size={17} aria-hidden="true" />
                登出
              </button>
              {error && (
                <p role="alert" className="mt-2 px-3 text-xs text-[#9c4734]">
                  {error}
                </p>
              )}
            </div>
          </nav>
        )}
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto max-w-[1320px] px-5 py-8 sm:px-8 sm:py-10 lg:px-10 xl:px-12 xl:py-11"
        >
          {returnTo && (
            <section
              className="mb-8 flex flex-col gap-4 rounded-lg bg-[#dfe9d9] p-5 sm:flex-row sm:items-center sm:justify-between"
              aria-label="單一登入"
            >
              <div>
                <h1 className="font-semibold">繼續登入應用</h1>
                <p className="mt-1 text-xs text-muted">前往已核准的單一登入流程。</p>
              </div>
              <a
                href={returnTo}
                className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-md bg-forest px-5 text-sm font-semibold text-white hover:bg-[#314536]"
              >
                繼續 SSO <ArrowRight size={16} aria-hidden="true" />
              </a>
            </section>
          )}
          <Screen route={route} me={me} onLogout={onLogout} />
        </main>
        <footer className="text-muted mx-auto flex max-w-[1460px] items-center justify-between gap-4 px-5 pb-8 text-xs sm:px-8 lg:px-10 xl:px-14">
          <span>HsuLab Portal</span>
        </footer>
      </div>
    </div>
  );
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
        if (!controller.signal.aborted) setSession({ status: "ready", me });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) setSession({ status: "guest" });
        else
          setSession({
            status: "error",
            message: error instanceof Error ? error.message : "入口服務暫時無法連線。",
          });
      });
    return () => controller.abort();
  }, [revision]);

  if (session.status === "loading")
    return (
      <div className="flex min-h-screen items-center justify-center px-6 text-center">
        <div>
          <output className="text-muted block text-sm">正在確認登入狀態…</output>
        </div>
      </div>
    );
  if (session.status === "error")
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="max-w-md rounded-lg bg-surface p-8 text-center">
          <h1 className="text-xl font-semibold">暫時無法開啟入口</h1>
          <p role="alert" className="text-muted mt-3 text-sm leading-7">
            {session.message}
          </p>
          <div className="mt-6">
            <ActionButton
              onClick={() => {
                setSession({ status: "loading" });
                setRevision((value) => value + 1);
              }}
            >
              重新連線
            </ActionButton>
          </div>
        </div>
      </div>
    );
  if (session.status === "guest")
    return <Login onAuthenticated={(me) => setSession({ status: "ready", me })} />;
  return <Dashboard me={session.me} onLogout={() => setSession({ status: "guest" })} />;
}
