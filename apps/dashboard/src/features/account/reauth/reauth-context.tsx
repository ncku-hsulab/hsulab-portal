import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { ApiError, getReauthStatus } from "@/api/client";
import { takeProviderReturn } from "./provider-return";

// The dialog (Passkey, authenticator and password steps) loads the first time it is needed.
const ReauthDialog = lazy(() =>
  import("./reauth-dialog").then((module) => ({ default: module.ReauthDialog })),
);

/** The person closed the re-verification or it failed; the original action did not run. */
export class ReauthCancelled extends Error {
  constructor() {
    super("Re-verification cancelled");
  }
}

/**
 * What the server asks for: "recent" is any method again; "strong" is a Passkey, the authenticator or
 * a GitHub/Discord account with two-factor on, because the account has one and this session does not.
 */
export type ReauthLevel = "recent" | "strong";

export function reauthLevel(error: unknown): ReauthLevel | null {
  if (!(error instanceof ApiError) || error.status !== 403) return null;
  if (error.code === "recent_login_required") return "recent";
  return error.code === "strong_factor_required" ? "strong" : null;
}

export function isRecentLoginRequired(error: unknown): boolean {
  return reauthLevel(error) === "recent";
}

type Guard = <T>(action: () => Promise<T>) => Promise<T>;

/**
 * Runs the action; only when the server asks for a verification, asks for it and runs the action
 * again. Each level is asked at most once. Still refused after a recent verification (a code by
 * email or a recovery code can be too weak), it asks for a strong one. A refused or failed
 * verification never runs the action again.
 */
export async function withReauth<T>(
  action: () => Promise<T>,
  ask: (level: ReauthLevel) => Promise<boolean>,
): Promise<T> {
  const asked = new Set<ReauthLevel>();
  for (;;) {
    try {
      return await action();
    } catch (error) {
      const refused = reauthLevel(error);
      if (!refused || asked.has("strong")) throw error;
      const level = asked.has(refused) ? "strong" : refused;
      asked.add(level);
      if (!(await ask(level))) throw new ReauthCancelled();
    }
  }
}
const ReauthContext = createContext<Guard | null>(null);

/**
 * Lets sensitive account actions ask for re-verification instead of failing. The action runs
 * once; if the server asks for a verification, the dialog proves it is still the same
 * account and the action runs again. Cancelling, failing or a different account means
 * the action is not retried. Concurrent requests share one dialog.
 */
export function ReauthProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [resolver, setResolver] = useState<((ok: boolean) => void) | null>(null);
  // Mounted from the first request on, so closing keeps its exit animation.
  const [needed, setNeeded] = useState(false);
  if (resolver !== null && !needed) setNeeded(true);
  const [level, setLevel] = useState<ReauthLevel>("recent");
  // Each request starts the dialog afresh, also one that follows while it is still open.
  const [request, setRequest] = useState(0);
  const asking = useRef<{ level: ReauthLevel; answer: Promise<boolean> } | null>(null);

  const ask = useCallback(async (wanted: ReauthLevel): Promise<boolean> => {
    // A strong verification also answers a request for a recent one, never the other way round.
    while (asking.current && asking.current.level === "recent" && wanted === "strong")
      if (!(await asking.current.answer)) return false;
    if (!asking.current) {
      setLevel(wanted);
      setRequest((value) => value + 1);
      const answer = new Promise<boolean>((resolve) => setResolver(() => resolve)).finally(() => {
        asking.current = null;
      });
      asking.current = { level: wanted, answer };
    }
    return asking.current.answer;
  }, []);

  // Back from GitHub / Discord: the page was reloaded, so the action has to be started again.
  useEffect(() => {
    if (!takeProviderReturn()) return;
    getReauthStatus()
      .then((status) => {
        if (status.strong && status.recentUntil) toast.success("已驗證，請再操作一次。");
      })
      .catch(() => undefined);
  }, []);

  const guard = useCallback<Guard>((action) => withReauth(action, ask), [ask]);

  return (
    <ReauthContext.Provider value={guard}>
      {children}
      {needed && (
        <Suspense fallback={null}>
          <ReauthDialog
            open={resolver !== null}
            level={level}
            request={request}
            userId={userId}
            onDone={(ok) => {
              resolver?.(ok);
              setResolver(null);
            }}
          />
        </Suspense>
      )}
    </ReauthContext.Provider>
  );
}

/** Wraps an action that may need a recent verification; see ReauthProvider. */
export function useReauth(): Guard {
  const guard = useContext(ReauthContext);
  if (!guard) throw new Error("useReauth must be used inside ReauthProvider");
  return guard;
}
