import { Component, type ReactNode } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { DelayedFallback, PendingIndicator } from "@ncku-hsulab/ui/loading";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { routeLabel, type RoutePath } from "../routes";
import { isChunkLoadError, recoverChunkLoad } from "@/lib/chunk-recovery";
import { reportRouteFailure } from "@/lib/route-diagnostics";

/** Each page's body as a placeholder, shaped like its real rows (MIGRATING 0.1.5, per page). */
const routeSkeleton: Record<RoutePath, ReactNode> = {
  "/": <ListSkeleton variant="navigation" caption groups={3} rows={4} />,
  "/status": (
    <ListSkeleton
      shape={{ leading: "none", detail: true, chevron: true }}
      caption
      groups={2}
      rows={4}
    />
  ),
  "/cli": null,
  "/cli/devices": <ListSkeleton variant="navigation" rows={2} />,
  "/mailbox": <ListSkeleton variant="two-line" rows={8} />,
  "/announcements": <ListSkeleton variant="two-line" caption rows={5} />,
  "/account": null,
  "/account/nas": (
    <>
      <ListSkeleton variant="value" rows={3} />
      <ListSkeleton variant="navigation" caption rows={2} />
    </>
  ),
  "/account/notifications": <ListSkeleton variant="toggle" caption groups={3} rows={4} />,
  "/notifications": <ListSkeleton variant="navigation" rows={8} />,
  "/security": <ListSkeleton variant="navigation" caption groups={2} rows={3} />,
  "/security/passkeys": <ListSkeleton variant="navigation" rows={2} />,
  "/security/authenticator": <ListSkeleton variant="value" groups={2} rows={2} />,
  "/security/linked": <ListSkeleton variant="profile" rows={2} />,
  "/security/sessions": <ListSkeleton variant="navigation" caption groups={2} rows={2} />,
  "/security/tokens": <ListSkeleton variant="navigation" caption rows={3} />,
  "/security/devices": null,
  "/services/apps": <ListSkeleton variant="navigation" caption groups={3} rows={4} />,
  "/admin": <ListSkeleton variant="value" caption groups={3} rows={3} />,
  "/admin/users": <ListSkeleton variant="profile" rows={8} />,
  "/admin/apps": <ListSkeleton variant="navigation" caption groups={3} rows={4} />,
  "/admin/connect": <ListSkeleton variant="navigation" rows={3} />,
  "/admin/mailboxes": <ListSkeleton variant="navigation" rows={5} />,
  "/admin/system": <ListSkeleton variant="value" caption rows={3} />,
  "/admin/nas": <ListSkeleton variant="profile" rows={5} />,
  "/admin/tokens": <ListSkeleton variant="navigation" caption rows={3} />,
  "/admin/sync": <ListSkeleton variant="value" caption groups={2} rows={3} />,
  "/admin/audit": <ListSkeleton variant="two-line" rows={8} />,
  "/docs": null,
  "/connect": <ListSkeleton variant="navigation" rows={3} />,
};

/**
 * A page whose code is still downloading: its real title at once, and its body's placeholder
 * only if the wait passes 300 ms (DESIGN.md §6.1). Static pages and ceremonies show no
 * placeholder.
 */
export function RoutePending({ route }: { route: RoutePath }) {
  const skeleton = routeSkeleton[route];
  return (
    <div aria-busy="true">
      <PageHeader phoneTitle="bar" title={routeLabel(route)} />
      {skeleton && <DelayedFallback>{skeleton}</DelayedFallback>}
    </div>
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
