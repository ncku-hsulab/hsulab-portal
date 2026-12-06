import { Component, type ReactNode } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { Skeleton } from "@ncku-hsulab/ui/skeleton";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { routeLabel, type RoutePath } from "../routes";
import { isChunkLoadError, recoverChunkLoad } from "@/lib/chunk-recovery";
import { reportRouteFailure } from "@/lib/route-diagnostics";

export function RoutePending({ route }: { route: RoutePath }) {
  return (
    <div aria-busy="true">
      <PageHeader phoneTitle="bar" title={routeLabel(route)} />
      <output aria-label="正在載入頁面" className="grid gap-3">
        <Skeleton className="h-20 rounded-2xl" />
        <Skeleton className="h-20 rounded-2xl" />
        <Skeleton className="h-20 rounded-2xl" />
      </output>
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
