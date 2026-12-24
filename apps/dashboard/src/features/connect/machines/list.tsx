import { MeshGroups } from "./mesh-groups";
import { Plus } from "lucide-react";
import { TourLink } from "@/features/tours";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { NavigationRow, Section } from "@ncku-hsulab/ui/list";
import { EmptyState, Notice, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Button } from "@ncku-hsulab/ui/button";
import { useListQuery } from "@/hooks/use-list-query";
import type { listMachines } from "../api/client";
import type { Machine } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { hasUpdate, machineMeta, ownerLabel, presence } from "../lib/format";
import { STREAM_DOWN_REFRESH_MS, useConnect } from "../lib/query";
import { machineIcon } from "../lib/ui";
import type { MachineScope } from "../views";
import { filterMachines, isNarrowed, machineQueryDefaults, type MachineQuery } from "./filter";
import { loadMachines, machinesKey } from "./machines-query";
import { useOwnerDisabled } from "./owner-status";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";

const pick = <T extends string>(value: string, options: readonly T[], fallback: T): T =>
  options.find((option) => option === value) ?? fallback;

/** Unknown values in a shared URL fall back to the defaults instead of hiding everything. */
function normalize(query: MachineQuery): MachineQuery {
  return {
    q: query.q,
    state: pick(query.state, ["all", "online", "offline"], "all"),
    kind: pick(query.kind, ["all", "PERSONAL", "LAB"], "all"),
    sort: pick(query.sort, ["name", "seen", "state"], "name"),
  };
}

/**
 * 機器 (proposal §2.1): find a machine and see at a glance whether it is up. The section header
 * and tabs live in ConnectPage; this is the content under them, so a tab switch keeps them.
 */
export function MachinesPage({
  scope,
  viewer,
  nav,
}: {
  scope: MachineScope;
  viewer: Viewer;
  nav: ConnectNav;
}) {
  const all = scope === "all" && viewer.isAdmin;
  const [machines, reload] = useConnect(machinesKey(all ? "all" : scope), loadMachines(scope), {
    fallbackMs: STREAM_DOWN_REFRESH_MS,
  });
  const [raw, setQuery] = useListQuery(machineQueryDefaults);
  const query = normalize(raw);
  const ownerDisabled = useOwnerDisabled(
    machines.status === "ready" ? machines.value.items : [],
    all,
  );

  const count = useRememberedCount(
    `connect/machines/${all ? "all" : scope}`,
    machines.status === "ready" ? machines.value.items.length : undefined,
    3,
  );
  return (
    <PageState
      status={machines.status}
      message={machines.status === "error" ? machines.message : undefined}
      onRetry={reload}
      skeleton={<ListSkeleton variant="navigation" rows={count} />}
    >
      {machines.status === "ready" && renderMachines(machines.value)}
    </PageState>
  );

  function renderMachines(value: Awaited<ReturnType<typeof listMachines>>) {
    const items = value.items;
    const inScope = all ? items : items.filter((machine) => machine.mine);
    const shown = filterMachines(inScope, query);
    const toolbar = inScope.length > 0 && (
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: all ? "搜尋名稱、主機或擁有者" : "搜尋名稱或主機",
        }}
        filters={[
          {
            label: "狀態",
            value: query.state,
            onChange: (state) => setQuery({ state: state as MachineQuery["state"] }),
            options: [
              { value: "all", label: "全部" },
              { value: "online", label: "線上" },
              { value: "offline", label: "離線" },
            ],
          },
          {
            label: "種類",
            value: query.kind,
            onChange: (kind) => setQuery({ kind: kind as MachineQuery["kind"] }),
            options: [
              { value: "all", label: "所有種類" },
              { value: "PERSONAL", label: "個人" },
              { value: "LAB", label: "實驗室" },
            ],
          },
        ]}
        sort={{
          value: query.sort,
          onChange: (sort) => setQuery({ sort: sort as MachineQuery["sort"] }),
          options: [
            { value: "name", label: "名稱" },
            { value: "state", label: "線上優先" },
            { value: "seen", label: "最近上線" },
          ],
        }}
      />
    );
    const rows = (list: Machine[], label: string) => (
      <Section label={label}>
        {list.map((machine) => (
          <MachineRow
            key={machine.id}
            machine={machine}
            nav={nav}
            ownerOff={all && ownerDisabled(machine)}
          />
        ))}
      </Section>
    );
    const noMatch = (
      <EmptyState
        title={query.q.trim() ? `找不到「${query.q.trim()}」` : "沒有符合的機器"}
        action={
          isNarrowed(query) && (
            <Button
              variant="ghost"
              className="rounded-full"
              onClick={() => setQuery({ q: "", state: "all", kind: "all" })}
            >
              清除篩選
            </Button>
          )
        }
      />
    );

    let content;
    if (all)
      content = !inScope.length ? (
        <EmptyState title="還沒有任何機器" />
      ) : !shown.length ? (
        noMatch
      ) : (
        <ByOwner machines={shown} nav={nav} />
      );
    else
      content = !inScope.length ? (
        <EmptyState
          title="還沒有機器"
          info="加入後，可以從其他電腦連線，也能把服務開成網址。"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button className="rounded-full" onClick={() => nav.go({ name: "add" })}>
                <Plus aria-hidden />
                加入機器
              </Button>
              <TourLink id="connect.add-machine" />
            </div>
          }
        />
      ) : !shown.length ? (
        noMatch
      ) : (
        rows(shown, "我的機器")
      );

    return (
      <>
        {!value.relayHealthy && (
          <Notice tone="warning" className="mb-4">
            暫時收不到機器回報，狀態可能不是最新的。
          </Notice>
        )}
        {toolbar}
        {all && import.meta.env.VITE_CONNECT2 === "1" && <MeshGroups machines={items} />}
        {content}
      </>
    );
  }
}

function MachineRow({
  machine,
  nav,
  ownerOff = false,
}: {
  machine: Machine;
  nav: ConnectNav;
  /** 管理主控台: the personal machine's owner is no longer an active account. */
  ownerOff?: boolean;
}) {
  const state = presence(machine);
  const view = { name: "machine", machine: machine.name, page: "overview" } as const;
  const pending = machine.pendingRequestCount ?? 0;
  const meta = [
    pending > 0 && `${pending} 個請求`,
    machine.kind === "LAB" && "實驗室",
    machineMeta(machine),
    hasUpdate(machine) && "有新版本",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <NavigationRow
      icon={machineIcon(machine.os)}
      title={machine.name}
      subtitle={meta || undefined}
      value={machine.online ? "線上" : "離線"}
      badges={ownerOff ? <StatusBadge label="擁有者已停用" tone="warn" /> : undefined}
      tone={state.tone === "good" ? "default" : "muted"}
      href={nav.href(view)}
      onNavigate={() => nav.go(view)}
      tour="connect-machine"
    />
  );
}

function ByOwner({ machines, nav }: { machines: Machine[]; nav: ConnectNav }) {
  const groups = new Map<string, Machine[]>();
  for (const machine of machines) {
    const owner = ownerLabel(machine);
    groups.set(owner, [...(groups.get(owner) ?? []), machine]);
  }
  return (
    <>
      {[...groups].map(([owner, owned]) => (
        <Section key={owner} caption={owner}>
          {owned.map((machine) => (
            <MachineRow key={machine.id} machine={machine} nav={nav} />
          ))}
        </Section>
      ))}
    </>
  );
}
