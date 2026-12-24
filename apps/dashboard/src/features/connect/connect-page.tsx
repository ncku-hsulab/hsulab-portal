import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { Boxes, Inbox, Network, Plus, Server, ShieldQuestion, type LucideIcon } from "lucide-react";
import type { Me } from "@/api/contract";
import { NavButton, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { TabCount } from "@ncku-hsulab/ui/resource-tabs";
import { SectionLayout } from "@ncku-hsulab/ui/section-layout";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { listRequests } from "./api/client";
import { CheckPage } from "./network/check-page";
import { NetworkPage } from "./network/page";
import { ServicesListPage } from "./services/page";
import { ConnectGate } from "./connect-gate";
import { AddMachinePage } from "./enroll/add-page";
import { EnrollPage } from "./enroll/enroll-page";
import { useConnect } from "./lib/query";
import { MachinesPage } from "./machines/list";
import { MachineScreen } from "./machines/machine-screen";
import { RequestPage } from "./requests/request-page";
import { ApprovePage } from "./approve/approve-page";
import { RequestsPage } from "./requests/inbox";
import {
  connectDepth,
  connectPath,
  consolePath,
  inConsole,
  parseConsoleLocation,
  parseFromLocation,
  type ConnectView,
} from "./views";

export type Viewer = { id: string; username: string; isAdmin: boolean };

/** 我的工作區 (the person's own machines) or 管理主控台 (every machine, admins). */
export type ConnectScope = "workspace" | "console";

/** How a Connect page moves: push, replace (after a create or delete), or back to a parent. */
export type ConnectNav = {
  go: (view: ConnectView) => void;
  replace: (view: ConnectView) => void;
  back: (parent: ConnectView) => void;
  /** The URL of a view in this context, for real links. */
  href: (view: ConnectView) => string;
  scope: ConnectScope;
};

const listTabs = [
  { value: "mine", label: "機器", icon: Server, view: { name: "machines", scope: "mine" } },
  { value: "services", label: "服務", icon: Boxes, view: { name: "services" } },
  {
    value: "network",
    label: "網路",
    icon: Network,
    view: { name: "network" },
  },
  {
    value: "requests",
    label: "存取請求",
    icon: Inbox,
    view: { name: "requests", box: "incoming" },
  },
  { value: "check", label: "檢查存取", icon: ShieldQuestion, view: { name: "check" } },
] as const satisfies readonly {
  value: string;
  label: string;
  icon: LucideIcon;
  view: ConnectView;
}[];
type ListTab = (typeof listTabs)[number]["value"] | "signing";

/** The tab a list-level view belongs to; null for pages below a list (a machine, 加入機器). */
function tabOf(view: ConnectView): ListTab | null {
  if (view.name === "machines") return "mine";
  if (view.name === "network" || view.name === "services" || view.name === "check")
    return view.name;
  if (view.name === "requests") return "requests";
  return null;
}

/**
 * HsuLab Connect (/connect/** and /admin/connect/**). List-level views share one header and
 * tab row that stay mounted while only the content changes; a machine has its own header and
 * tabs; enrollment and requests stay in the workspace.
 */
export function ConnectPage({ me, scope = "workspace" }: { me: Me; scope?: ConnectScope }) {
  const adminScope = scope === "console";
  const pages = useNestedPages(
    adminScope ? parseConsoleLocation : parseFromLocation,
    adminScope ? consolePath : connectPath,
  );
  const appNavigate = useNavigate();
  const viewer: Viewer = { id: me.id, username: me.username, isAdmin: me.roles.includes("admin") };
  // In the console, the list is everyone's; pages that are the person's own open in the workspace.
  const fit = (view: ConnectView): ConnectView =>
    adminScope && view.name === "machines" ? { name: "machines", scope: "all" } : view;
  const local = (view: ConnectView) => !adminScope || inConsole(view);
  const href = (view: ConnectView) => {
    const next = fit(view);
    return local(next) ? (adminScope ? consolePath(next) : connectPath(next)) : connectPath(next);
  };
  const move = (view: ConnectView, how: "go" | "replace" | "back") => {
    const next = fit(view);
    if (!local(next)) return appNavigate(connectPath(next));
    pages[how](next);
  };
  const nav: ConnectNav = {
    go: (view) => move(view, "go"),
    replace: (view) => move(view, "replace"),
    back: (view) => move(view, "back"),
    href,
    scope,
  };
  const view = pages.view;
  const tab = tabOf(view);

  let content;
  switch (view.name) {
    case "network":
      content = <NetworkPage nav={nav} />;
      break;
    case "services":
      content = <ServicesListPage viewer={viewer} nav={nav} />;
      break;
    case "check":
      content = <CheckPage nav={nav} />;
      break;
    case "machines":
      content = <MachinesPage scope={view.scope} viewer={viewer} nav={nav} />;
      break;
    case "add":
      content = <AddMachinePage viewer={viewer} nav={nav} />;
      break;
    case "enroll":
      content = <EnrollPage code={view.code} viewer={viewer} nav={nav} />;
      break;
    case "requests":
      content = <RequestsPage box={view.box} nav={nav} />;
      break;
    case "request":
      content = <RequestPage id={view.id} nav={nav} />;
      break;
    case "approve":
      content = (
        <ApprovePage id={view.id} onDone={() => nav.back({ name: "machines", scope: "mine" })} />
      );
      break;
    case "machine":
      content = (
        <MachineScreen
          name={view.machine}
          page={view.page}
          cid={view.cid}
          service={view.service}
          viewer={viewer}
          nav={nav}
        />
      );
      break;
  }
  // One key per view of this level: the list tabs are one view (SectionLayout moves between
  // them), a machine is one (its tabs and the pages below them are stages inside it).
  const viewKey =
    tab !== null ? "list" : view.name === "machine" ? `machine/${view.machine}` : href(view);
  return (
    <ConnectGate>
      <ViewTransition
        viewKey={viewKey}
        depth={connectDepth(view)}
        // A machine's split view and charts use the whole width; lists and flows of plain rows
        // keep the narrow column (app/page-width.ts).
        width={view.name === "machine" || view.name === "network" ? "wide" : "narrow"}
      >
        {tab !== null ? (
          <ConnectSection tab={tab} adminScope={adminScope} nav={nav}>
            {content}
          </ConnectSection>
        ) : (
          content
        )}
      </ViewTransition>
    </ConnectGate>
  );
}

/** The list-level header and tabs, kept mounted while the content below changes. */
function ConnectSection({
  tab,
  adminScope,
  nav,
  children,
}: {
  tab: ListTab;
  adminScope: boolean;
  nav: ConnectNav;
  children: React.ReactNode;
}) {
  const client = useQueryClient();
  const refreshing = useIsFetching({ queryKey: ["connect"] }) > 0;
  // The badge and the 存取請求 tab are the same read, so opening the tab shows it at once.
  const [incoming] = useConnect(
    ["requests", "incoming"],
    (signal) => listRequests("incoming", signal),
    { enabled: !adminScope },
  );
  const pending =
    incoming.status === "ready"
      ? incoming.value.filter((request) => request.status === "PENDING").length
      : 0;
  const prefetch = (value: ListTab) => {
    if (value === "requests")
      void client.prefetchQuery({
        queryKey: ["connect", "requests", "incoming"],
        queryFn: ({ signal }) => listRequests("incoming", signal),
      });
  };
  const header = (
    <PageHeader
      phoneTitle="large"
      title="HsuLab Connect"
      navTitle="Connect"
      refreshing={refreshing}
      info={adminScope ? undefined : "從其他地方連到你的電腦和伺服器，也能分享給成員。"}
      actions={
        // In words from 640 px; phones show the ＋ alone.
        <NavButton icon={Plus} collapse tour="connect-add" onClick={() => nav.go({ name: "add" })}>
          加入機器
        </NavButton>
      }
    />
  );
  // Both scopes share the network. The console has a single machine list, and 檢查存取.
  const tabs = adminScope
    ? listTabs.filter((item) => ["mine", "network", "check"].includes(item.value))
    : listTabs.filter((item) => item.value !== "check");
  return (
    <SectionLayout
      label="HsuLab Connect 頁面"
      title="HsuLab Connect"
      header={header}
      value={tab}
      root="mine"
      phoneRoot="list+content"
      onPrefetch={prefetch}
      onSelect={(value) => {
        const target = listTabs.find((item) => item.value === value);
        if (target) nav.replace(target.view);
      }}
      pages={tabs.map((item) => ({
        value: item.value as ListTab,
        label: adminScope && item.value === "mine" ? "所有機器" : item.label,
        icon: item.icon,
        href: nav.href(item.view),
        badge: item.value === "requests" ? <TabCount value={pending} /> : undefined,
        summary: item.value === "requests" && pending ? `${pending} 個待核准` : undefined,
        tone: "warn" as const,
      }))}
    >
      {children}
    </SectionLayout>
  );
}
