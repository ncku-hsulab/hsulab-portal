import { MeshGroups } from "./mesh-groups";
import { Laptop, Plus } from "lucide-react";
import { TourLink } from "@/features/tours";
import { useMemo, useState } from "react";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { ActionRow, NavigationRow, Section, RowButton, ValueRow } from "@ncku-hsulab/ui/list";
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
import { useNetwork } from "../network/model";
import { useRequestSheet } from "../requests/request-sheet";
import type { MachineScope } from "../views";
import { filterMachines, isNarrowed, machineQueryDefaults, type MachineQuery } from "./filter";
import { loadMachines, machinesKey } from "./machines-query";
import { PortsSheet } from "./my-access";
import {
  filterShared,
  ownComputers,
  portShares,
  sharedDetail,
  sharedMachines,
  type SharedMachine,
} from "./shared-access";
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
  const shared = scope === "shared";
  const request = useRequestSheet((sent) => nav.go({ name: "request", id: sent.id }));
  const [ports, setPorts] = useState<SharedMachine | null>(null);
  // A port share lives in the network, not in the machine list: 分享給我 reads both.
  const [network, reloadNetwork] = useNetwork({ enabled: shared });
  const listed = machines.status === "ready" ? machines.value.items : null;
  const sharedWithMe = useMemo(
    () =>
      sharedMachines(
        shared ? (listed ?? []) : [],
        shared && listed && network.status === "ready"
          ? portShares(network.value, listed)
          : new Map(),
      ),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the snapshot, not its wrapper
    [shared, listed, network.status === "ready" ? network.value : null],
  );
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
      // Not before the ports are known: a machine would move from 請求存取 to the shared ones.
      status={
        machines.status === "ready" && shared && network.status === "loading"
          ? "loading"
          : machines.status
      }
      message={machines.status === "error" ? machines.message : undefined}
      onRetry={reload}
      skeleton={<ListSkeleton variant="navigation" rows={count} />}
    >
      {machines.status === "ready" && renderMachines(machines.value)}
    </PageState>
  );

  function renderMachines(value: Awaited<ReturnType<typeof listMachines>>) {
    const items = value.items;
    const inScope = all ? items : shared ? [] : items.filter((machine) => machine.mine);
    const shown = filterMachines(inScope, query);
    const sharedRows = filterShared(sharedWithMe, query);
    const withAccess = new Set(sharedWithMe.map((row) => row.id));
    const lab = shared
      ? filterMachines(
          items.filter((m) => !m.mine && m.kind === "LAB" && !withAccess.has(m.id)),
          query,
        )
      : [];
    const toolbar = (inScope.length > 0 || (shared && (items.length > 0 || isNarrowed(query)))) && (
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: shared
            ? "搜尋機器、擁有者或連接埠"
            : all
              ? "搜尋名稱、主機或擁有者"
              : "搜尋名稱或主機",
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
        info="換個關鍵字、狀態或種類看看。"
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
        <EmptyState title="還沒有任何機器" info="成員加入機器後會列在這裡。" />
      ) : !shown.length ? (
        noMatch
      ) : (
        <ByOwner machines={shown} nav={nav} />
      );
    else if (shared) {
      const nothing = !sharedRows.length && !lab.length;
      content = (
        <>
          {network.status === "error" && (
            <Section label="連接埠">
              <ActionRow
                label="重新載入分享的連接埠"
                detail={network.message}
                onClick={reloadNetwork}
              />
            </Section>
          )}
          {nothing && isNarrowed(query)
            ? noMatch
            : !sharedWithMe.length
              ? // Unread ports are not 「沒有」: the row above says so.
                network.status !== "error" && (
                  <EmptyState title="還沒有分享給你的機器" info="其他成員分享的機器會列在這裡。" />
                )
              : sharedRows.length > 0 && (
                  <Section label="分享給我的機器">
                    {sharedRows.map((row) => (
                      <SharedRow key={row.id} row={row} nav={nav} onPorts={setPorts} />
                    ))}
                  </Section>
                )}
          {!ownComputers(items).length && !isNarrowed(query) && (
            <Section label="你的電腦">
              <ActionRow
                icon={Laptop}
                label="加入你的電腦"
                detail="分享給你的連接埠，要從自己的電腦連線"
                onClick={() => nav.go({ name: "add" })}
              />
            </Section>
          )}
          {lab.length > 0 && (
            <Section caption="其他實驗室機器">
              {lab.map((machine) => (
                <ValueRow
                  key={machine.id}
                  icon={machineIcon(machine.os)}
                  label={machine.name}
                  trailing={
                    <RowButton
                      label={`請求使用 ${machine.name}`}
                      onClick={() => request.ask(machine)}
                    >
                      請求存取
                    </RowButton>
                  }
                />
              ))}
            </Section>
          )}
        </>
      );
    } else
      content = !inScope.length ? (
        <EmptyState
          title="加入機器後，在哪都能連線，也能把它的服務開成網址。"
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
        {request.sheet}
        {ports && <PortsSheet row={ports} onClose={() => setPorts(null)} />}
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

/** One machine of 分享給我: it opens its page, or its ports when there is no page for me. */
function SharedRow({
  row,
  nav,
  onPorts,
}: {
  row: SharedMachine;
  nav: ConnectNav;
  onPorts: (row: SharedMachine) => void;
}) {
  const view = { name: "machine", machine: row.name, page: "overview" } as const;
  const look = {
    icon: machineIcon(row.os),
    title: row.name,
    subtitle: sharedDetail(row),
    value: row.online ? "線上" : "離線",
    tone: row.online ? ("default" as const) : ("muted" as const),
  };
  return row.canOpen ? (
    <NavigationRow {...look} href={nav.href(view)} onNavigate={() => nav.go(view)} />
  ) : (
    <NavigationRow {...look} onClick={() => onPorts(row)} />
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
