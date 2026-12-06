import { CloudOff, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { EmptyState, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import { listMachines } from "./api/client";
import { setTokenSource, exchangePortalSession } from "./api/token";
import { useConnect } from "./lib/query";

/**
 * Section-level degradation (proposal §1.3): when the token exchange or Connect itself does
 * not answer, only the Connect page body says so; the shell and every other section keep
 * working. It retries by itself (5 s, 10 s, 30 s, then every 60 s while visible).
 *
 * While the probe is still loading the section renders as usual: its header and tabs are real
 * and the page below shows its own placeholder, so there is one placeholder, not the gate's
 * and then the list's (DESIGN.md §6.1).
 */
export function ConnectGate({ children }: { children: ReactNode }) {
  const [probe, retry] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal));
  // Tokens belong to this signed-in visit: dropped when the section closes (and on sign-out).
  useEffect(() => () => setTokenSource(exchangePortalSession), []);
  if (probe.status === "error" && probe.unreachable)
    return (
      <>
        <PageHeader phoneTitle="large" title="HsuLab Connect" navTitle="Connect" />
        <ConnectUnavailable onRetry={retry} />
      </>
    );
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
    <div role="alert">
      <EmptyState
        icon={<CloudOff />}
        title="HsuLab Connect 暫時無法連線"
        info="其他入口功能照常使用，會自動重試。"
        action={
          <Button variant="outline" className="rounded-full" onClick={onRetry}>
            <RefreshCw aria-hidden />
            再試一次
          </Button>
        }
      />
    </div>
  );
}
