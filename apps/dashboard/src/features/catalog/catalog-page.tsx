import { AppWindow, Network } from "lucide-react";
import { NavAddButton } from "@ncku-hsulab/ui/nav-actions";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
  getAppCategories,
  removeApplicationIcon,
  updateApplication,
  getApps,
  setAppPosition,
  applyIconPreset,
  uploadApplicationIcon,
  type CreateApplicationInput,
} from "@/api/client";
import { FlowDialog } from "@ncku-hsulab/ui/flow-dialog";
import { EmptyState, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import type { RoutePath } from "@/app/routes";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { linkRouteSso, loadAppRoutes, type AppRoutesOverview } from "@/features/app-routes/client";
import { NewRouteView } from "@/features/app-routes/components/new-route-view";
import { syncPending } from "@/features/app-routes/lib/sync-status";
import { useUnfinishedEntries } from "@/features/app-routes/lib/url-state";
import type { AppChanges } from "@/features/applications/components/app-shared";
import { AppKindsHelpButton } from "@/features/app-kinds/help-dialog";
import { DocLink } from "@/features/docs/doc-link";
import {
  NewAppView,
  type DirectoryPlacement,
} from "@/features/applications/components/new-app-view";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import { queryClient } from "@/lib/query-client";
import { DirectoryList } from "./directory-list";
import { EntryScreen, type EntryNav, type RouteState } from "./entry-screen";
import { inWorkspace, kindOf, mergeCategories } from "./model";
import { NewItemChooser, type RouteVia } from "./new-item";
import type { NewKind } from "./views";
import {
  catalogPath,
  entryView,
  isConsoleBase,
  markFlow,
  useCatalogPages,
  viewUnderRoute,
  type CatalogBase,
  type CatalogView,
} from "./views";
import { PageState, useContentSwap, useRememberedCount } from "@ncku-hsulab/ui/loading";
import { DetailHeaderSkeleton, ListSkeleton } from "@ncku-hsulab/ui/skeleton";

const titles: Record<CatalogBase, string> = {
  "/admin/apps": "應用目錄",
  "/services/apps": "我的應用",
};

const newTitles = {
  bookmark: "新增書籤",
  sso: "新增單一登入應用",
  route: "新增自架服務",
} as const;

/**
 * Why no 自架服務 can be added yet, in the words of the chooser; null when one can. Without
 * approved networks HsuLab Connect still works: only 直接連線 waits for them (in its step).
 */
function routeBlocked(data: AppRoutesOverview | null): string | null {
  // Still loading: 下一步 is pending instead (no loading sentence, DESIGN.md §6.1).
  if (!data) return null;
  if (!data.suffix) return "伺服器尚未設定 apps 網域";
  return null;
}

const descriptions: Record<CatalogBase, ReactNode> = {
  "/admin/apps": (
    <>
      實驗室所有成員的書籤、單一登入應用與自架服務。 <DocLink topic="app-kinds" variant="info" />
    </>
  ),
  "/services/apps": (
    <>
      你和所屬群組負責的書籤、單一登入應用與自架服務。 <DocLink topic="app-kinds" variant="info" />
    </>
  ),
};

/**
 * 應用目錄 (管理主控台, every member's entries) and 我的應用 (我的工作區, the viewer's own, the
 * same cached lists narrowed): a list with its header, an entry's page with its tabs, and the
 * create flows. Every page has its own URL below the list it was opened from.
 */
export function CatalogPage({
  base,
  viewer: person,
}: {
  base: CatalogBase;
  /** Unused: pages below link with the app's router (kept for the shell's call). */
  goTo?: (path: RoutePath) => void;
  /** Admins see every entry in the console; in 我的工作區 everyone sees only their own. */
  viewer: { id: string; username: string; isAdmin: boolean; roles: readonly string[] };
}) {
  // 我的工作區 (/services/*): an admin sees and acts exactly as a member does (CONSOLE-IA §1).
  const console = isConsoleBase(base);
  const viewer = { id: person.id, isAdmin: person.isAdmin && console, roles: person.roles };
  const ownOnly = !console;
  const [appsResource, reloadApps] = useResource(getAdminApps, ["admin", "apps"], true, true);
  // 應用目錄 as this person sees it (the launcher's read), for a new app's 位置.
  const [directoryResource, reloadDirectory] = useResource(getApps, ["apps"], true);
  const directory = directoryResource.status === "ready" ? directoryResource.value : [];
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
  const pages = useCatalogPages(base);
  const { view, go, replace, back } = pages;
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  /** 自架服務's 連線 as picked in 新增應用 (null: the flow's own default). */
  const [via, setVia] = useState<RouteVia | null>(null);
  /** The kind 新增應用 shows, kept while its steps go back and forth. */
  const [chosen, setChosen] = useState<NewKind>("route");
  const [ssoBusy, setSsoBusy] = useState(false);
  const [createError, setCreateError] = useState("");
  const reauth = useReauth();
  const title = titles[base];
  const hrefOf = (next: CatalogView) => catalogPath(base, next);
  // A change to an entry shows in both lists, and a new category in every picker.
  const reload = () => {
    reloadApps();
    reloadDirectory();
    reloadRoutes();
    reloadCategories();
  };

  const allApps = appsResource.status === "ready" ? appsResource.value : [];
  // The same cached lists as the console, narrowed here: switching contexts reads nothing new.
  // 我的應用: what the server marks as one's own (`mine`); a route's sign-in app has the route's
  // owner, so it stays with its route.
  const apps = ownOnly ? allApps.filter(inWorkspace) : allApps;
  const allRoutes = routesResource.status === "ready" ? routesResource.value : null;
  const owned = new Set(apps.map((item) => item.id));
  const routes =
    allRoutes && ownOnly
      ? { ...allRoutes, routes: allRoutes.routes.filter((route) => owned.has(route.applicationId)) }
      : allRoutes;
  const onList = view.name === "list";
  const unfinished = useUnfinishedEntries(
    onList ? (routes?.routes ?? []) : [],
    routes?.sync ?? null,
  );
  const app = "id" in view ? apps.find((item) => item.id === view.id) : undefined;
  // A route and its sign-in app are one entry: the route's.
  const linkedSso = app?.ssoApplicationId
    ? apps.find((item) => item.id === app.ssoApplicationId)
    : undefined;
  const ownerEntry =
    app?.routeApplicationId && apps.some((item) => item.id === app.routeApplicationId)
      ? app.routeApplicationId
      : null;
  useEffect(() => {
    if (ownerEntry && "id" in view) replace(viewUnderRoute(view, ownerEntry));
  }, [ownerEntry, view, replace]);

  // A 自架服務's page follows the gateway while it is still taking a change, so the state
  // settles by itself; once every gateway holds the newest version nothing is re-read.
  const polling =
    app !== undefined &&
    kindOf(app) === "route" &&
    routes !== null &&
    (syncPending(routes.sync) ||
      // Its machine's answer reaches Portal a moment after it was signed.
      routes.routes.some(
        (route) => route.applicationId === app.id && route.status === "waiting_machine",
      ));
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

  /** Runs one change, reports it and reloads; true when it worked. */
  async function run(action: () => Promise<unknown>, success: string, failure: string) {
    // One change at a time: a second press while one runs does nothing (controls grey out
    // only past 300 ms).
    if (busy) return false;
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

  /** Creates the app and lands on it; for a route, also links it and lands on its SSO page. */
  async function create(
    input: CreateApplicationInput,
    placement?: DirectoryPlacement,
    forRoute?: { entryId: string; routeId: string },
  ) {
    setBusy(true);
    setCreateError("");
    try {
      const created = await reauth(() => createApplication(input));
      if (forRoute) {
        try {
          await linkRouteSso(forRoute.routeId, created.id);
        } catch (error) {
          // The app exists; it simply stays its own entry until attached.
          toast.error(
            errorMessage(error, `已建立「${created.name}」，但沒有附加到自架服務，請再試一次。`),
          );
          reload();
          replace(entryView(created.id, "sso"));
          return true;
        }
        toast.success(`已建立並附加「${created.name}」`);
        reload();
        replace(entryView(forRoute.entryId, "sso"));
        return true;
      }
      // Listing and place are set right after creation (the create call has no fields for them).
      if (placement)
        await (
          placement.listed
            ? setAppPosition(created.id, placement.after)
            : updateApplication(created.id, { listed: false })
        ).catch(() =>
          toast.error(`已建立「${created.name}」，但位置沒有儲存，請到它的「設定」修改。`),
        );
      toast.success(`已建立「${created.name}」草稿`);
      reload();
      replace(entryView(created.id, input.protocolSettings ? "sso" : "overview"));
      return true;
    } catch (error) {
      if (!(error instanceof ReauthCancelled))
        setCreateError(errorMessage(error, "暫時無法建立應用。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const refreshing =
    (appsResource.status === "ready" && appsResource.refreshing) ||
    (routesResource.status === "ready" && routesResource.refreshing);
  const listLevel = view.name === "list";
  // 新增應用 is a dialog over the list; its steps keep their URLs (/new, /new/<kind>).
  const inFlow = view.name === "new" || view.name === "new-kind";
  const newRoute = hrefOf({ name: "new-kind", kind: "route" });
  const blocked = routeBlocked(routes);
  const openNetworks = () => navigate("/admin/system/networks");

  /**
   * The dialog's steps are history entries. Each remembers how many entries lie between it and
   * the page it was opened from (`newFlow`: the list, or a machine's 開放成網址), so closing goes
   * back there instead of leaving the chooser behind the back button. Opened by a link (no count):
   * the list replaces it.
   */
  const flowDepth = () => {
    const depth: unknown = window.history.state?.newFlow;
    return typeof depth === "number" ? depth : null;
  };
  const openNew = () => {
    go({ name: "new" });
    markFlow(1);
  };
  const openKind = (kind: NewKind) => {
    const depth = flowDepth();
    go({ name: "new-kind", kind });
    if (depth !== null) markFlow(depth + 1);
  };
  const closeFlow = () => {
    const depth = flowDepth();
    if (depth !== null) window.history.go(-depth);
    else replace({ name: "list" });
  };

  const section = (children: ReactNode) => (
    <>
      <PageHeader
        phoneTitle="bar"
        title={title}
        info={descriptions[base]}
        refreshing={refreshing}
        actions={<NavAddButton label="新增應用" tour="apps-new" onClick={openNew} />}
      />
      {children}
    </>
  );

  let content: ReactNode;
  const loaded = appsResource.status === "ready";
  // Placeholder rows per category group: the last list seen this session, else four.
  const groupRows = useRememberedCount(
    `catalog/${base}`,
    loaded ? Math.ceil(apps.length / 3) : undefined,
    4,
  );
  // The list's loading and ready states are one PageState, so a placeholder that appeared keeps
  // its minimum and the list fades in over it.
  const listSkeleton = <ListSkeleton variant="navigation" caption groups={3} rows={groupRows} />;
  // An item's loading frame and its screen are different components: the shared timing holds a
  // placeholder that appeared its minimum and fades the screen in over it.
  const entrySwap = useContentSwap(!listLevel && !inFlow && appsResource.status === "loading");
  // The same for 新增應用's steps that wait for the list (and the routes, for 自架服務).
  const flowKind = view.name === "new-kind" ? view.kind : null;
  const flowSwap = useContentSwap(
    inFlow &&
      !!flowKind &&
      (appsResource.status === "loading" ||
        (flowKind === "route" && !routes && routesResource.status === "loading")),
  );
  if (!loaded || (!listLevel && !inFlow && entrySwap.hold)) {
    const failed =
      appsResource.status === "error"
        ? appsResource.message
        : routesResource.status === "error"
          ? routesResource.message
          : null;
    const state = (
      <PageState
        status={failed !== null ? "error" : "loading"}
        message={failed ?? undefined}
        onRetry={reload}
        skeleton={
          listLevel || inFlow ? (
            listSkeleton
          ) : (
            <>
              <DetailHeaderSkeleton leading="icon" />
              <ListSkeleton variant="value" rows={3} />
            </>
          )
        }
      />
    );
    content =
      listLevel || inFlow ? (
        section(state)
      ) : (
        <>
          <PageHeader phoneTitle="bar" title={title} />
          {state}
        </>
      );
  } else if (view.name === "list" || inFlow)
    content = section(
      <PageState status="ready" skeleton={listSkeleton}>
        <DirectoryList
          apps={apps}
          unfinished={unfinished}
          viewer={viewer}
          hrefOf={(id) => hrefOf(entryView(id))}
          open={(id) => go(entryView(id))}
          create={openNew}
        />
      </PageState>,
    );
  else if (
    !app &&
    ownOnly &&
    person.isAdmin &&
    "id" in view &&
    allApps.some(
      (item) => item.id === view.id && item.owner.kind === "role" && item.owner.key === "admin",
    )
  )
    content = (
      <>
        <PageHeader phoneTitle="bar" title="應用目錄" />
        <EmptyState
          icon={<AppWindow />}
          title="由管理員共同管理"
          info="請到管理主控台查看或編輯這個應用。"
          action={
            <Button
              className="rounded-full"
              onClick={() => navigate(catalogPath("/admin/apps", view))}
            >
              前往應用目錄
            </Button>
          }
        />
      </>
    );
  else if (!app)
    content = (
      <>
        <PageHeader phoneTitle="bar" title="找不到應用" />
        <EmptyState
          icon={<AppWindow />}
          title="找不到這個應用"
          info="可能已被刪除，或不是你管理的。"
          action={
            <Button
              variant="outline"
              className="rounded-full"
              onClick={() => replace({ name: "list" })}
            >
              回到{title}
            </Button>
          }
        />
      </>
    );
  else {
    const isRoute = kindOf(app) === "route";
    const route = isRoute
      ? routes?.routes.find((item) => item.applicationId === app.id)
      : undefined;
    const routeState: RouteState | null = !isRoute
      ? null
      : routes && route
        ? { status: "ready", data: routes, route }
        : {
            status: routesResource.status === "error" ? "error" : "loading",
            message: routesResource.status === "error" ? routesResource.message : undefined,
            retry: reloadRoutes,
          };
    const nav: EntryNav = { hrefOf, go, replace, back, navigate };
    content = (
      <div className={entrySwap.fade}>
        <EntryScreen
          viewerId={person.id}
          app={app}
          view={view}
          nav={nav}
          console={viewer.isAdmin}
          machineScope={viewer.isAdmin ? "all" : "mine"}
          route={routeState}
          linkedSso={linkedSso}
          ssoCandidates={apps.filter((item) => item.linkable)}
          categories={mergeCategories(
            categoriesResource.status === "ready" ? categoriesResource.value : [],
            apps,
          )}
          busy={busy || ssoBusy}
          refreshing={refreshing}
          newRouteHref={newRoute}
          run={run}
          reload={reload}
          onSave={(target, changes: AppChanges) =>
            run(() => updateApplication(target.id, changes), "已儲存", "暫時無法儲存。")
          }
          onIconUpload={(file) =>
            run(
              () => uploadApplicationIcon(app.id, file, app.iconId),
              "圖示已更新",
              "圖示上傳失敗。",
            )
          }
          onIconPreset={(choice) =>
            run(
              () => applyIconPreset({ appId: app.id }, choice, app.iconId),
              "圖示已更新",
              "圖示沒有套用，請再試一次。",
            )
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
          onDeleted={() => {
            replace({ name: "list" });
            reload();
          }}
          onSsoBusyChange={setSsoBusy}
          createSso={(input) =>
            route
              ? create(input, undefined, { entryId: app.id, routeId: route.id })
              : Promise.resolve(false)
          }
          createError={createError}
        />
      </div>
    );
  }

  let flow: ReactNode = null;
  if (inFlow) {
    const kind = view.name === "new-kind" ? view.kind : null;
    const machine = (view.name === "new-kind" && view.machine) || null;
    const categories = mergeCategories(
      categoriesResource.status === "ready" ? categoriesResource.value : [],
      apps,
    );
    let body: ReactNode;
    if (!kind)
      body = (
        <NewItemChooser
          kind={chosen}
          setKind={setChosen}
          via={via ?? "machine"}
          setVia={setVia}
          routeBlocked={blocked}
          routePending={!routes && routesResource.status === "loading"}
          onNext={() => {
            if (chosen !== "route") setVia(null);
            else setVia(via ?? "machine");
            openKind(chosen);
          }}
        />
      );
    else if (!loaded || (kind === "route" && !routes) || flowSwap.hold)
      body = (
        <PageState
          skeleton={<ListSkeleton variant="value" caption rows={3} />}
          status={
            flowSwap.hold
              ? "loading"
              : appsResource.status === "error" || routesResource.status === "error"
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
        />
      );
    else if (kind === "route" && routes)
      body = blocked ? (
        // Checked before the first step: a form that cannot succeed is not offered.
        <EmptyState
          icon={<Network />}
          title="還不能新增自架服務"
          info={blocked}
          action={
            viewer.isAdmin &&
            routes.suffix && (
              <Button className="rounded-full" onClick={openNetworks}>
                <Network />
                設定可轉送網段
              </Button>
            )
          }
        />
      ) : (
        <NewRouteView
          via={machine ? "machine" : via}
          machine={machine}
          data={routes}
          categories={categories}
          machineScope={viewer.isAdmin ? "all" : "mine"}
          // From a machine there was no chooser: the way back is the machine.
          back={machine ? closeFlow : () => back({ name: "new" })}
          onCreated={(created) => replace(entryView(created.applicationId))}
          reload={reload}
          directory={directory}
          viewer={{ id: person.id, username: person.username, isAdmin: viewer.isAdmin }}
        />
      );
    else
      body = (
        <NewAppView
          key={kind}
          kind={kind === "sso" ? "sso" : "bookmark"}
          categories={categories}
          customClientId={viewer.isAdmin}
          busy={busy}
          error={createError}
          back={() => back({ name: "new" })}
          onSubmit={create}
          apps={directory}
        />
      );
    flow = (
      <FlowDialog
        open
        onClose={closeFlow}
        tour="app-new-type"
        stepKey={kind ?? "choose"}
        title={kind ? newTitles[kind] : "新增應用"}
        description={kind ? `${newTitles[kind]}的步驟` : "選擇要新增的應用種類"}
        info={
          kind === "route" ? (
            <>
              用 名稱.apps.hsulab.net 開放你架的服務，可以要求先登入 HsuLab。{" "}
              <DocLink topic="access-protection" variant="info" />
            </>
          ) : kind === "sso" ? (
            <>
              建立後是草稿，把設定填進服務後再啟用。 <DocLink topic="sso-apps" variant="info" />
            </>
          ) : kind ? undefined : (
            <>
              三種應用差在誰檢查登入。 <DocLink topic="app-kinds" variant="info" />
            </>
          )
        }
        actions={kind ? undefined : <AppKindsHelpButton compact />}
      >
        <div className={flowSwap.fade}>{body}</div>
      </FlowDialog>
    );
  }

  // One key per level: the list (it stays still under 新增應用's dialog) and an entry, whose tabs
  // and the pages below them are stages inside it (entry-screen.tsx).
  const viewKey =
    listLevel || inFlow ? "list" : "id" in view ? `entry/${view.id}` : catalogPath(base, view);
  return (
    <>
      <ViewTransition viewKey={viewKey} depth={listLevel || inFlow ? 0 : 1}>
        {content}
      </ViewTransition>
      {flow}
    </>
  );
}
