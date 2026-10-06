import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { ApiError } from "@/api/client";
import { ReauthDialog } from "./reauth-dialog";

/** The person closed the re-verification or it failed; the original action did not run. */
export class ReauthCancelled extends Error {
  constructor() {
    super("Re-verification cancelled");
  }
}

export function isRecentLoginRequired(error: unknown): boolean {
  return (
    error instanceof ApiError && error.status === 403 && error.code === "recent_login_required"
  );
}

type Guard = <T>(action: () => Promise<T>) => Promise<T>;

/**
 * Runs the action; only when the server asks for a recent verification, asks for one and runs
 * the action exactly once more. A refused or failed verification never runs it again.
 */
export async function withReauth<T>(
  action: () => Promise<T>,
  ask: () => Promise<boolean>,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!isRecentLoginRequired(error)) throw error;
  }
  if (!(await ask())) throw new ReauthCancelled();
  return action();
}
const ReauthContext = createContext<Guard | null>(null);

/**
 * Lets sensitive account actions ask for re-verification instead of failing. The action runs
 * once; if the server answers recent_login_required, the dialog proves it is still the same
 * account and the action runs one more time. Cancelling, failing or a different account means
 * the action is not retried. Concurrent requests share one dialog.
 */
export function ReauthProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [resolver, setResolver] = useState<((ok: boolean) => void) | null>(null);
  const asking = useRef<Promise<boolean> | null>(null);

  const ask = useCallback(() => {
    if (!asking.current) {
      asking.current = new Promise<boolean>((resolve) => setResolver(() => resolve)).finally(() => {
        asking.current = null;
      });
    }
    return asking.current;
  }, []);

  const guard = useCallback<Guard>((action) => withReauth(action, ask), [ask]);

  return (
    <ReauthContext.Provider value={guard}>
      {children}
      <ReauthDialog
        open={resolver !== null}
        userId={userId}
        onDone={(ok) => {
          resolver?.(ok);
          setResolver(null);
        }}
      />
    </ReauthContext.Provider>
  );
}

/** Wraps an action that may need a recent verification; see ReauthProvider. */
export function useReauth(): Guard {
  const guard = useContext(ReauthContext);
  if (!guard) throw new Error("useReauth must be used inside ReauthProvider");
  return guard;
}
