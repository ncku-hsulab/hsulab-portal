import { RouteOff } from "lucide-react";
import { DataState, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { loadAppRoutes } from "../client";
import { NetworksView } from "../components/networks-view";
import { NewRouteView } from "../components/new-route-view";
import { OverviewView } from "../components/overview-view";
import { PublishView } from "../components/publish-view";
import { RouteView } from "../components/route-view";
import { RulesView } from "../components/rules-view";
import { SectionView } from "../components/section-view";
import { parentView, useSubPath, viewDepth, viewPath, type View } from "../lib/sub-path";

/**
 * 應用路由: an overview, one page per route, one page per setting, a step-by-step new route,
 * the approved networks and the publish page. Each has its own URL below /admin/routes.
 */
export function AppRoutesPage() {
  const [resource, reload] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  const { view, go, replace, back } = useSubPath();
  const up = () => back(parentView(view) ?? { name: "overview" });

  if (resource.status !== "ready")
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader title="應用路由" />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
          rows={4}
        />
      </div>
    );
  const data = resource.value;
  const route =
    view.name === "route" || view.name === "section"
      ? data.routes.find((item) => item.id === view.id)
      : undefined;

  let content: React.ReactNode;
  if ((view.name === "route" || view.name === "section" || view.name === "rules") && !route)
    content = (
      <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
        <RouteOff className="mb-3 size-8 text-muted-foreground" aria-hidden />
        <p className="font-medium">找不到這條路由</p>
        <p className="mt-1 mb-5 text-sm text-muted-foreground">可能已被刪除</p>
        <Button
          variant="outline"
          className="rounded-full"
          onClick={() => replace({ name: "overview" })}
        >
          回到應用路由
        </Button>
      </div>
    );
  else if (view.name === "route" && route)
    content = <RouteView data={data} route={route} go={go} replace={replace} reload={reload} />;
  else if (view.name === "section" && route)
    content = (
      <SectionView
        key={`${route.id}:${view.section}:${route.revision}`}
        data={data}
        route={route}
        section={view.section}
        back={up}
        reload={reload}
      />
    );
  else if (view.name === "rules" && route)
    content = (
      <RulesView
        key={`${route.id}:rules:${route.revision}`}
        route={route}
        back={up}
        reload={reload}
      />
    );
  else if (view.name === "new")
    content = <NewRouteView data={data} back={up} replace={replace} reload={reload} />;
  else if (view.name === "networks")
    content = <NetworksView data={data} back={up} reload={reload} />;
  else if (view.name === "publish")
    content = <PublishView data={data} back={up} go={go} reload={reload} />;
  else content = <OverviewView data={data} go={go} reload={reload} />;

  // Portal's own slide: deeper pages come from the right, going up from the left. The old page
  // leaves while the new one enters (popLayout), so there is never a blank frame.
  return (
    <ViewTransition viewKey={viewPath(view as View)} depth={viewDepth(view)} className="max-w-3xl">
      {content}
    </ViewTransition>
  );
}
