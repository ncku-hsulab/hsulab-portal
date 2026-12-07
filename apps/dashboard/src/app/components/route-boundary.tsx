import { Component, type ReactNode } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { Loader2 } from "lucide-react";
import { DelayedFallback, PendingIndicator } from "@ncku-hsulab/ui/loading";
import { isChunkLoadError, recoverChunkLoad } from "@/lib/chunk-recovery";
import { reportRouteFailure } from "@/lib/route-diagnostics";

/**
 * A page whose code is still downloading: nothing for the first 300 ms, then one quiet 「載入中」
 * (DESIGN.md §6.1). No title or placeholder rows: the page's own header, breadcrumbs and shape
 * appear together when it renders, so nothing jumps from a guessed layout to the real one.
 */
export function RoutePending() {
  return (
    <DelayedFallback>
      <div className="flex items-center justify-center gap-2 py-16 text-[15px] text-muted-foreground">
        <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
        載入中
      </div>
    </DelayedFallback>
  );
}

/** The recovery screen's authenticator step while its code loads: a small mark, no list. */
export function RecoveryPending() {
  return (
    <div className="grid place-items-center py-8">
      <PendingIndicator pending label="正在載入頁面" />
    </div>
  );
}

/** A failed lazy import must leave the shell and its navigation usable. */
export class RouteBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error("Portal route failed", error);
    reportRouteFailure(error);
    if (isChunkLoadError(error)) void recoverChunkLoad();
  }
  render() {
    return this.state.failed ? (
      <div role="alert" className="grid gap-3 rounded-2xl border border-border bg-card p-6">
        <p>此頁暫時無法載入，請重新載入後再試。</p>
        <Button
          variant="outline"
          className="justify-self-start"
          onClick={() => window.location.reload()}
        >
          重新載入
        </Button>
      </div>
    ) : (
      this.props.children
    );
  }
}
