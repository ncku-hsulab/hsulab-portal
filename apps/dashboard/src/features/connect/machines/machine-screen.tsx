import {
  Activity,
  Boxes,
  LayoutList,
  Settings2,
  Share2,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";
import { useEffect } from "react";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { Button } from "@ncku-hsulab/ui/button";
import { EmptyState, Notice, NavButton, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { TabCount } from "@ncku-hsulab/ui/resource-tabs";
import { NavLevel } from "@ncku-hsulab/ui/navigation/nav-level";
import { SectionLayout } from "@ncku-hsulab/ui/section-layout";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import { TabIntro } from "@ncku-hsulab/ui/tab-intro";
import { getMachine, getMachineByName } from "../api/client";
import type { Grantee, MachineDetail } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { presence } from "../lib/format";
import { STREAM_DOWN_REFRESH_MS, useConnect } from "../lib/query";
import type { Names } from "../signing/describe";
import type { ConnectView, MachinePage } from "../views";
import { AccessPage } from "./access";
import { AccountConfirmPage } from "./account-confirm";
import { ActivityPage } from "./activity";
import { HistoryPage } from "./history";
import { OverviewPage } from "./overview";
import { ServicePage, ServicesPage } from "./services";
import { HandoverPage } from "../handover/handover-page";
import { SettingsPage } from "./settings";
import { SshPage } from "./ssh";
import { machineSummaries } from "./summaries";
import { effectivePolicy } from "./reductions";
import { openTerminalHere, terminalBlockedReason } from "@/features/terminal/launch";
import { PeoplePage } from "./accounts";
import { PersonPage } from "./person-page";
import { PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";

export { type Access } from "./capabilities";
import { accessOf, redirectOf, visibleTabs, type Access } from "./capabilities";
import { useOwnerDisabled } from "./owner-status";

export function namesFor(machine: MachineDetail): Names {
  return {
    machine: machine.name,
    person: (grantee: Grantee) => personName(machine, grantee),
    device: (keyId) =>
      machine.grants.find((grant) => grant.deviceKeyId === keyId)?.deviceLabel ?? undefined,
  };
}

export function personName(machine: MachineDetail, grantee: Grantee): string {
  const grant = machine.grants.find(
    (item) => item.grantee.id === grantee.id && item.grantee.type === grantee.type,
  );
  if (grant?.granteeName) return grant.granteeName;
  if (machine.ownerName && machine.ownerUserId === grantee.id) return machine.ownerName;
  const signer = machine.policy?.signers.find((item) => item.userId === grantee.id);
  if (signer?.name) return signer.name;
  return grantee.type === "role"
    ? `角色 ${grantee.id.slice(0, 8)}`
    : `成員 ${grantee.id.slice(0, 8)}`;
}

export type MachineProps = {
  machine: MachineDetail;
  access: Access;
  viewer: Viewer;
  nav: ConnectNav;
  reload: () => void;
};

const pageLabels: Record<MachinePage, string> = {
  overview: "概覽",
  services: "服務",
  service: "服務",
  access: "分享",
  history: "簽署紀錄",
  ssh: "SSH 與終端機",
  confirm: "建立本機帳號",
  people: "可登入的人",
  person: "登入設定",
  activity: "活動",
  settings: "設定",
  handover: "移交",
};
const pageIcons: Partial<Record<MachinePage, LucideIcon>> = {
  overview: LayoutList,
  services: Boxes,
  access: Share2,
  ssh: SquareTerminal,
  activity: Activity,
  settings: Settings2,
};
/** The tab a page sits under: 簽署紀錄 under 存取, a confirmation under 本機帳號, a service under 服務. */
const tabOf = (page: MachinePage): MachinePage =>
  page === "history"
    ? "access"
    : page === "confirm" || page === "people" || page === "person"
      ? "ssh"
      : page === "handover"
        ? "settings"
        : page === "service"
          ? "services"
          : page;

/**
 * /connect/m/<name>/… (and /admin/connect/m/<name>/…): resolves the name (following a
 * rename), then shows the machine's header and tabs, which stay mounted while a tab's content
 * changes below them.
 *
 * Two levels (DESIGN.md §7): the tabs are one level (SectionLayout: siblings rise, phones drill
 * in), and a page below a tab (a service, 簽署紀錄, a confirmation) is the section's `below`
 * page: its own screen on phones, pushed inside the pane beside (or under) the tabs on wider
 * screens, sliding in from its tab and back out to it.
 */
export function MachineScreen({
  name,
  page,
  cid,
  service,
  viewer,
  nav,
}: {
  name: string;
  page: MachinePage;
  cid?: string;
  /** The service's name, on its own page (…/services/<name>). */
  service?: string;
  viewer: Viewer;
  nav: ConnectNav;
}) {
  const [resolved, retryName] = useConnect(["by-name", name], (signal) =>
    getMachineByName(name, signal),
  );
  const id = resolved.status === "ready" ? resolved.value.id : null;
  const [detail, reload] = useConnect(["machine", id], (signal) => getMachine(id!, signal), {
    enabled: id !== null,
    fallbackMs: STREAM_DOWN_REFRESH_MS,
  });
  // D9: an old name lands on the current one, so the URL in the bar is the right one to share.
  const current = resolved.status === "ready" ? resolved.value.name : name;
  useEffect(() => {
    if (current !== name) nav.replace({ name: "machine", machine: current, page, cid, service });
  }, [current, name, page, cid, service, nav]);

  const machine = detail.status === "ready" ? detail.value : null;
  // A page the viewer may not see opens the page they have instead (capabilities.ts).
  const memberPage = machine ? redirectOf(page, accessOf(machine, viewer, nav.scope)) : null;
  useEffect(() => {
    if (memberPage) nav.replace({ name: "machine", machine: current, page: memberPage });
  }, [memberPage, current, nav]);
  // 管理主控台: a personal machine whose owner is no longer an active account says so on every page.
  const ownerOffOf = useOwnerDisabled(machine ? [machine] : [], nav.scope === "console");
  const ownerOff = machine ? ownerOffOf(machine) : false;
  const list: ConnectView = {
    name: "machines",
    scope: machine && !machine.mine ? "shared" : "mine",
  };
  const listCrumbs: Crumb[] =
    nav.scope === "workspace" && machine && !machine.mine
      ? [{ label: "分享給我", href: nav.href(list), onNavigate: () => nav.back(list) }]
      : [];
  const at = (target: MachinePage): ConnectView => ({
    name: "machine",
    machine: current,
    page: target,
  });
  const machineCrumbs = nav.crumbs([
    ...listCrumbs,
    { label: current, href: nav.href(at("overview")), onNavigate: () => nav.back(at("overview")) },
  ]);
  // Pages below a tab (簽署紀錄 under 存取, a confirmation under 本機帳號, a service).
  const deep =
    page === "history" ||
    page === "confirm" ||
    page === "service" ||
    page === "people" ||
    page === "person" ||
    page === "handover";
  const deepTitle = page === "service" && service ? service : pageLabels[page];
  const crumbs = deep
    ? [
        ...machineCrumbs,
        {
          label: pageLabels[tabOf(page)],
          href: nav.href(at(tabOf(page))),
          onNavigate: () => nav.back(at(tabOf(page))),
        },
        // 登入設定 sits below 可登入的人.
        ...(page === "person"
          ? [
              {
                label: pageLabels.people,
                href: nav.href(at("people")),
                onNavigate: () => nav.back(at("people")),
              },
            ]
          : []),
        { label: deepTitle, href: "" },
      ]
    : machineCrumbs;

  if (resolved.status === "error" && resolved.httpStatus === 404)
    return (
      <>
        <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title={name} />
        <EmptyState title="找不到這台機器" info="它可能已被移除，或沒有分享給你。" />
      </>
    );
  if (resolved.status !== "ready" || !machine) {
    const failed =
      resolved.status === "error" ? resolved : detail.status === "error" ? detail : null;
    return (
      <>
        <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title={current} />
        <PageState
          status={failed ? "error" : "loading"}
          message={failed?.message}
          onRetry={failed === resolved ? retryName : reload}
          skeleton={<ListSkeleton variant="value" caption groups={2} rows={4} />}
        />
      </>
    );
  }
  const access = accessOf(machine, viewer, nav.scope);
  const props: MachineProps = { machine, access, viewer, nav, reload };
  const state = presence(machine);
  // 「個人機器」 or 「實驗室機器」; 「<username> 分享」 when someone else's machine is shared with you.
  const subtitle =
    machine.kind === "LAB"
      ? "實驗室機器"
      : machine.mine
        ? "個人機器"
        : `${machine.ownerUsername ?? machine.ownerName ?? "其他成員"} 分享`;
  const tabs = visibleTabs(access);
  let content;
  switch (page) {
    case "services":
      content = <ServicesPage {...props} />;
      break;
    case "service":
      content = <ServicePage {...props} service={service ?? ""} />;
      break;
    case "access":
      content = <AccessPage {...props} />;
      break;
    case "history":
      content = <HistoryPage {...props} />;
      break;
    case "ssh":
      content = <SshPage {...props} />;
      break;
    case "people":
      content = <PeoplePage {...props} />;
      break;
    case "person":
      content = <PersonPage {...props} userId={cid ?? ""} />;
      break;
    case "confirm":
      content = <AccountConfirmPage {...props} cid={cid ?? ""} />;
      break;
    case "activity":
      content = <ActivityPage {...props} />;
      break;
    case "settings":
      content = <SettingsPage {...props} />;
      break;
    case "handover":
      content = <HandoverPage {...props} />;
      break;
    default:
      content = <OverviewPage {...props} />;
  }
  // 終端機 is one tap from any page of the machine (the SSH tab has the same action, with more).
  const terminalBlock = terminalBlockedReason({
    online: machine.online,
    sshEnabled: effectivePolicy(machine).sshEnabled,
    accounts: machine.sshLogin?.accounts.length ?? 0,
  });
  const header = (
    <PageHeader
      phoneTitle="bar"
      // The whole trail, down to a page below a tab; its back link leads out of the machine.
      breadcrumbs={crumbs}
      title={machine.name}
      refreshing={detail.status === "ready" && detail.refreshing}
      status={<StatusText label={state.label} tone={state.tone} />}
      subtitle={subtitle}
      actions={
        <>
          {access.grantee && page !== "ssh" && (
            <NavButton strong={false} onClick={() => nav.go(at("ssh"))}>
              連線方式
            </NavButton>
          )}
          <Button
            disabled={terminalBlock !== null}
            title={terminalBlock ?? undefined}
            // Back from the terminal returns to the page the person is on (its path, validated there).
            className="h-9 gap-1.5 rounded-full px-3.5 max-sm:size-10 max-sm:px-0"
            onClick={() => openTerminalHere(machine.name, window.location.pathname)}
          >
            {/* Filled: the one primary action on the page. Under 640px the icon alone; the words stay the accessible name. */}
            <SquareTerminal className="size-4 shrink-0" strokeWidth={2} aria-hidden />
            <span className="max-sm:sr-only">終端機</span>
          </Button>
        </>
      }
    />
  );
  // Shown under the header on every tab and sub-page of an administrator's view (see accessOf).
  const shown = (
    <>
      {ownerOff && (
        <Notice className="mb-4" tone="warning">
          擁有者已停用。把它移交給其他人，或由機器本身重設，才能繼續管理。
        </Notice>
      )}
      {access.administering && (
        <Notice className="mb-4" tone="info">
          以管理員身分檢視
        </Notice>
      )}
      {content}
    </>
  );
  const pending = machine.pendingRequestCount ?? 0;
  const summaries = machineSummaries(machine, access.can("reduce"), viewer.id);
  // A page below a tab (deep): its own header, whose crumbs end at it. Phones show it as its own
  // screen; tablets and desktops keep the machine's header and tabs and push it in the pane.
  const deepPage = (
    <>
      <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title={deepTitle} />
      {shown}
    </>
  );
  if (tabs.length === 0)
    return (
      <NavLevel
        open={deep ? `${page}/${service ?? cid ?? ""}` : null}
        list={
          <>
            {header}
            {shown}
          </>
        }
      >
        {deepPage}
      </NavLevel>
    );
  return (
    <SectionLayout
      label={`${machine.name} 的頁面`}
      title={machine.name}
      crumbs={machineCrumbs}
      header={header}
      value={tabOf(page)}
      root="overview"
      // Phones: 概覽 is the root list (usage and facts, then 管理); wide screens: the split
      // view's list says each sub-page's state, and 概覽 does not repeat it (2026-12-06).
      phoneRoot="content+list"
      listCaption={access.can("reduce") ? "管理" : "你可以使用"}
      onSelect={(value) => nav.replace(at(value))}
      pages={tabs.map((value) => ({
        value,
        label: pageLabels[value],
        icon: pageIcons[value] ?? LayoutList,
        href: nav.href(at(value)),
        badge: value === "access" ? <TabCount value={pending} /> : undefined,
        summary: summaries[value]?.text,
        tone: summaries[value]?.tone,
      }))}
      below={
        deep ? { key: `${page}/${service ?? cid ?? ""}`, depth: page === "person" ? 2 : 1 } : null
      }
    >
      {deep ? deepPage : shown}
    </SectionLayout>
  );
}

/** A section heading inside a machine tab: the machine's header and tabs sit above it. */
export function MachineHeader({
  title,
  description,
  actions,
  info,
}: {
  machine?: MachineDetail;
  nav?: ConnectNav;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  info?: React.ReactNode;
}) {
  // Every tab shows the same visible heading row on desktop: TabIntro draws it only with an ⓘ or
  // actions, so an empty placeholder stands in for the actions. On phones it portals into an empty
  // bar and draws nothing; the title and ⓘ stay where they were. The explanation follows the
  // sub-page's title (docs/UI-PATTERNS.md §6).
  return <TabIntro title={title} actions={actions ?? <></>} info={info ?? description} />;
}
