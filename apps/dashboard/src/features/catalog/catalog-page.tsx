import { AppWindow, RouteOff } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
  getAppCategories,
  removeApplicationIcon,
  updateApplication,
  uploadApplicationIcon,
  type CreateApplicationInput,
} from "@/api/client";
import type { RoutePath } from "@/app/routes";
import { DataState, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { loadAppRoutes, type AppRoutesOverview } from "@/features/app-routes/client";
import { NetworksSheet } from "@/features/app-routes/components/networks-view";
import { NewRouteView } from "@/features/app-routes/components/new-route-view";
import { PublishSheet } from "@/features/app-routes/components/publish-view";
import { RulesView } from "@/features/app-routes/components/rules-view";
import type { AppChanges } from "@/features/applications/components/app-shared";
import { AppSectionView } from "@/features/applications/components/app-section-view";
import { NewAppView } from "@/features/applications/components/new-app-view";
import { SsoPage } from "@/features/applications/components/sso-settings-panel";
import { useResource } from "@/hooks/use-resource";
import { applicationCategory } from "@/lib/application-category";
import { errorMessage } from "@/lib/errors";
import { queryClient } from "@/lib/query-client";
import { DirectoryList } from "./directory-list";
import { ItemDetail, type RouteState } from "./item-detail";
import { kindOf, mergeCategories } from "./model";
import { NewItemChooser } from "./new-item";
import { RoutesList } from "./routes-list";
import {
  catalogDepth,
  catalogPath,
  parentCatalogView,
  useCatalogPages,
  type CatalogBase,
  type CatalogView,
} from "./views";

const titles: Record<CatalogBase, string> = {
  "/admin/apps": "應用目錄",
  "/admin/routes": "應用路由",
};

/** Why no route can be added yet, in the words of the chooser; null when one can. */
function routeBlocked(data: AppRoutesOverview | null, isAdmin: boolean): string | null {
  if (!data) return "正在讀取路由設定…";
  if (!data.suffix) return "伺服器尚未設定應用路由網域";
  if (!data.allowAnyUpstream && data.networks.length === 0)
    return isAdmin ? "先到應用路由設定可轉送網段" : "管理員設定可轉送網段後即可新增";
  return null;
}

/**
 * 應用目錄 and 應用路由: two lists of the same entries (all of them, or only the routes) and
 * one set of pages below either: an entry's page with the sections of its kind, its settings,
 * SSO and route rules, and 新增. Each page has its own URL below the list it was opened from.
 */
export function CatalogPage({
  base,
  goTo,
  viewer,
}: {
  base: CatalogBase;
  goTo: (path: RoutePath) => void;
  /** Admins see every entry; members only their own. */
  viewer: { id: string; isAdmin: boolean };
}) {
  const [appsResource, reloadApps] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const [routesResource, reloadRoutes] = useResource(
    loadAppRoutes,
    ["admin", "app-routes"],
    true,
    true,
  );
  const [categoriesResource, reloadCategories] = useResource(getAppCategories, [
    "admin",
    "app-categories",
  ]);
  const { view, go, replace, back } = useCatalogPages(base);
  const [busy, setBusy] = useState(false);
  const [ssoBusy, setSsoBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const [sheet, setSheet] = useState<"networks" | "publish" | null>(null);
  const reauth = useReauth();
  const title = titles[base];
  const hrefOf = (next: CatalogView) => catalogPath(base, next);
  const up = () => back(parentCatalogView(base, view) ?? { name: "list" });
  // A change to an entry shows in both lists, and a new category in every picker.
  const reload = () => {
    reloadApps();
    reloadRoutes();
    reloadCategories();
  };

  const routes = routesResource.status === "ready" ? routesResource.value : null;
  const apps =
    appsResource.status === "ready"
      ? appsResource.value.map((app) => ({ ...app, category: applicationCategory(app.category) }))
      : [];
  const app = "id" in view ? apps.find((item) => item.id === view.id) : undefined;
  const routeOf = (applicationId: string) =>
    routes?.routes.find((route) => route.applicationId === applicationId);

  // 應用路由 and every route page follow the gateway, so 套用 and its result show up by themselves.
  const polling = base === "/admin/routes" || (app !== undefined && kindOf(app) === "route");
  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible")
        void queryClient.refetchQueries({
          queryKey: ["admin", "app-routes"],
          exact: true,
          type: "active",
        });
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [polling]);

  // An old /admin/routes/r/<route id> link becomes the route's entry page once routes are known.
  const legacy = view.name === "legacy-route" ? view : null;
  const legacyTarget = legacy && routes?.routes.find((route) => route.id === legacy.routeId);
  useEffect(() => {
    if (legacy && legacyTarget)
      replace(
        legacy.rules
          ? { name: "rules", id: legacyTarget.applicationId }
          : { name: "item", id: legacyTarget.applicationId },
      );
  }, [legacy, legacyTarget, replace]);

  /** Runs one change, reports it and reloads; true when it worked. */
  async function run(action: () => Promise<unknown>, success: string, failure: string) {
    setBusy(true);
    try {
      await action();
      toast.success(success);
      reload();
      return true;
    } catch (error) {
      toast.error(errorMessage(error, failure));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create(input: CreateApplicationInput) {
    setBusy(true);
    setCreateError("");
    try {
      const created = await reauth(() => createApplication(input));
      toast.success(`已建立「${created.name}」草稿`);
      reload();
      replace(
        input.protocolSettings ? { name: "sso", id: created.id } : { name: "item", id: created.id },
      );
      return true;
    } catch (error) {
      if (!(error instanceof ReauthCancelled))
        setCreateError(errorMessage(error, "暫時無法建立應用。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (appsResource.status !== "ready" || (base === "/admin/routes" && !routes))
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader title={title} />
        <DataState
          status={
            appsResource.status === "error" || routesResource.status === "error"
              ? "error"
              : "loading"
          }
          message={
            appsResource.status === "error"
              ? appsResource.message
              : routesResource.status === "error"
                ? routesResource.message
                : undefined
          }
          onRetry={reload}
          rows={4}
        />
      </div>
    );

  const categories = mergeCategories(
    categoriesResource.status === "ready" ? categoriesResource.value : [],
    apps,
  );
  const route = app ? routeOf(app.id) : undefined;
  const routeState: RouteState | null =
    !app || kindOf(app) !== "route"
      ? null
      : routes && route
        ? { status: "ready", data: routes, route }
        : {
            status: routesResource.status === "error" ? "error" : "loading",
            message: routesResource.status === "error" ? routesResource.message : undefined,
            retry: reloadRoutes,
          };
  const pendingAppIds = new Set(
    (routes?.changes ?? []).flatMap((change) => {
      const changed = routes?.routes.find((item) => item.id === change.routeId);
      return changed ? [changed.applicationId] : [];
    }),
  );
  const pending = busy || ssoBusy;
  const openRoute = (routeId: string) => {
    const target = routes?.routes.find((item) => item.id === routeId);
    if (target) go({ name: "item", id: target.applicationId });
  };

  let content: React.ReactNode;
  if (legacy && !legacyTarget)
    content = routes ? (
      <Missing
        icon={<RouteOff className="mb-3 size-8 text-muted-foreground" aria-hidden />}
        text="找不到這條路由"
        hint="可能已被刪除"
        backLabel={`回到${title}`}
        onBack={() => replace({ name: "list" })}
      />
    ) : (
      <DataState
        status={routesResource.status === "error" ? "error" : "loading"}
        message={routesResource.status === "error" ? routesResource.message : undefined}
        onRetry={reloadRoutes}
      />
    );
  else if ("id" in view && !app)
    content = (
      <Missing
        icon={<AppWindow className="mb-3 size-8 text-muted-foreground" aria-hidden />}
        text="找不到這個項目"
        hint="可能已被刪除，或不是你管理的"
        backLabel={`回到${title}`}
        onBack={() => replace({ name: "list" })}
      />
    );
  else if (view.name === "item" && app)
    content = (
      <ItemDetail
        app={app}
        route={routeState}
        backLabel={title}
        onBack={up}
        showOwner={viewer.isAdmin}
        busy={pending}
        hrefOf={hrefOf}
        go={go}
        goTo={goTo}
        run={run}
        reload={reload}
        onEnable={() =>
          run(
            () => enableApplication(app.id),
            `已啟用「${app.name}」`,
            "暫時無法啟用，請確認設定。",
          )
        }
        onDisable={() =>
          run(() => disableApplication(app.id), `已停用「${app.name}」`, "暫時無法停用。")
        }
        onRouteDeleted={() => {
          replace({ name: "list" });
          reload();
        }}
        openPublish={() => setSheet("publish")}
      />
    );
  else if (view.name === "section" && app)
    content = (
      <AppSectionView
        key={`${app.id}:${view.section}`}
        app={app}
        section={view.section}
        categories={categories}
        busy={pending}
        back={up}
        onSave={(changes: AppChanges) =>
          run(() => updateApplication(app.id, changes), "已儲存", "暫時無法儲存。")
        }
        onIconUpload={(file) =>
          run(() => uploadApplicationIcon(app.id, file, app.iconId), "圖示已更新", "圖示上傳失敗。")
        }
        onIconRemove={() =>
          app.iconId
            ? run(
                () => removeApplicationIcon(app.id, app.iconId!),
                "圖示已移除",
                "暫時無法移除圖示。",
              )
            : Promise.resolve(false)
        }
      />
    );
  else if ((view.name === "sso" || view.name === "sso-edit") && app)
    content = (
      <SsoPage
        app={app}
        editing={view.name === "sso-edit"}
        back={up}
        goEdit={() => go({ name: "sso-edit", id: app.id })}
        onChange={reload}
        onBusyChange={setSsoBusy}
      />
    );
  else if (view.name === "rules" && app)
    content =
      routeState?.status === "ready" ? (
        <RulesView
          key={`${routeState.route.id}:rules`}
          route={routeState.route}
          back={up}
          reload={reload}
        />
      ) : (
        <DataState
          status={routeState?.status === "error" ? "error" : "loading"}
          message={routeState?.status === "error" ? routeState.message : undefined}
          onRetry={reloadRoutes}
        />
      );
  else if (view.name === "new")
    content = (
      <NewItemChooser
        back={up}
        hrefOf={(kind) => hrefOf({ name: "new-kind", kind })}
        pick={(kind) => go({ name: "new-kind", kind })}
        routeBlocked={routeBlocked(routes, viewer.isAdmin)}
      />
    );
  else if (view.name === "new-kind" && view.kind === "route")
    content = routes ? (
      <NewRouteView
        data={routes}
        categories={categories}
        backLabel={base === "/admin/routes" ? title : "新增"}
        back={up}
        onCreated={(created) => replace({ name: "item", id: created.applicationId })}
        reload={reload}
      />
    ) : (
      <DataState
        status={routesResource.status === "error" ? "error" : "loading"}
        message={routesResource.status === "error" ? routesResource.message : undefined}
        onRetry={reloadRoutes}
      />
    );
  else if (view.name === "new-kind" && view.kind !== "route")
    content = (
      <NewAppView
        key={view.kind}
        kind={view.kind}
        backLabel="新增"
        categories={categories}
        customClientId={viewer.isAdmin}
        busy={busy}
        error={createError}
        back={up}
        onSubmit={create}
      />
    );
  else if (base === "/admin/routes" && routes)
    content = (
      <RoutesList
        data={routes}
        isAdmin={viewer.isAdmin}
        hrefOf={(id) => hrefOf({ name: "item", id })}
        open={(id) => go({ name: "item", id })}
        create={() => go({ name: "new-kind", kind: "route" })}
        reload={reload}
        openNetworks={() => setSheet("networks")}
        openPublish={() => setSheet("publish")}
      />
    );
  else
    content = (
      <DirectoryList
        apps={apps}
        categories={categories}
        pendingAppIds={pendingAppIds}
        viewer={viewer}
        hrefOf={(id) => hrefOf({ name: "item", id })}
        open={(id) => go({ name: "item", id })}
        create={() => go({ name: "new" })}
        reload={reload}
      />
    );

  // Portal's own slide: deeper pages come from the right, going up from the left.
  return (
    <>
      <ViewTransition
        viewKey={catalogPath(base, view)}
        depth={catalogDepth(view)}
        className="max-w-3xl"
      >
        {content}
      </ViewTransition>
      {routes && viewer.isAdmin && (
        <NetworksSheet
          data={routes}
          open={sheet === "networks"}
          onOpenChange={(open) => setSheet(open ? "networks" : null)}
          reload={reload}
        />
      )}
      {routes && (
        <PublishSheet
          data={routes}
          open={sheet === "publish"}
          onOpenChange={(open) => setSheet(open ? "publish" : null)}
          openRoute={(routeId) => {
            setSheet(null);
            openRoute(routeId);
          }}
          reload={reload}
        />
      )}
    </>
  );
}

function Missing({
  icon,
  text,
  hint,
  backLabel,
  onBack,
}: {
  icon: React.ReactNode;
  text: string;
  hint: string;
  backLabel: string;
  onBack: () => void;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon}
      <p className="font-medium">{text}</p>
      <p className="mt-1 mb-5 text-sm text-muted-foreground">{hint}</p>
      <Button variant="outline" className="rounded-full" onClick={onBack}>
        {backLabel}
      </Button>
    </div>
  );
}
