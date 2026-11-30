import { CloudOff, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { DataState } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { listMachines } from "./api/client";
import { setTokenSource, exchangePortalSession } from "./api/token";
import { useConnect } from "./lib/query";

/**
 * Section-level degradation (proposal §1.3): when the token exchange or Connect itself does
 * not answer, only the Connect page body says so; the shell and every other section keep
 * working. It retries by itself (5 s, 10 s, 30 s, then every 60 s while visible).
 */
export function ConnectGate({ children }: { children: ReactNode }) {
  const [probe, retry] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal));
  // Tokens belong to this signed-in visit: dropped when the section closes (and on sign-out).
  useEffect(() => () => setTokenSource(exchangePortalSession), []);
  if (probe.status === "loading") return <DataState status="loading" onRetry={retry} rows={3} />;
  if (probe.status === "error" && probe.unreachable) return <ConnectUnavailable onRetry={retry} />;
  return <>{children}</>;
}

const schedule = [5_000, 10_000, 30_000];

export function ConnectUnavailable({
  onRetry,
  compact = false,
}: {
  onRetry: () => void;
  /** One line, for places outside the section (pickers, previews). */
  compact?: boolean;
}) {
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const wait = schedule[attempt] ?? 60_000;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") onRetry();
      setAttempt((value) => value + 1);
    }, wait);
    return () => window.clearTimeout(timer);
  }, [attempt, onRetry]);
  if (compact)
    return <p className="text-[13px] text-muted-foreground">HsuLab Connect 暫時無法連線</p>;
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 py-10 sm:items-center sm:text-center"
    >
      <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
        <CloudOff className="size-5" aria-hidden />
      </span>
      <h1 className="text-xl font-semibold">HsuLab Connect 暫時無法連線</h1>
      <p className="max-w-sm text-sm text-pretty text-muted-foreground">
        其他入口功能照常使用。我們會自動重試。
      </p>
      <Button variant="outline" className="mt-2 rounded-full" onClick={onRetry}>
        <RefreshCw aria-hidden />
        再試一次
      </Button>
    </div>
  );
}
