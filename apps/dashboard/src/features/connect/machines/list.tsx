import { useNetwork } from "../network/model";
import { SharedPorts, sharedTargets } from "./shared-ports";
import { MeshGroups } from "./mesh-groups";
import { Plus } from "lucide-react";
import { TourLink } from "@/features/tours";
import { useMemo, useState } from "react";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { NavigationRow, Section, RowButton, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState, Notice, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Button } from "@ncku-hsulab/ui/button";
import { useListQuery } from "@/hooks/use-list-query";
import { listMachines } from "../api/client";
import type { Machine } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { grantWordsFor, hasUpdate, left, machineMeta, ownerLabel, presence } from "../lib/format";
import { STREAM_DOWN_REFRESH_MS, useConnect } from "../lib/query";
import { code, machineIcon } from "../lib/ui";
import { RequestSheet } from "../requests/request-sheet";
import type { MachineScope } from "../views";
import { filterMachines, isNarrowed, machineQueryDefaults, type MachineQuery } from "./filter";
import { machineRelation } from "./relation";
import { useOwnerDisabled } from "./owner-status";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";

/** The query key of a scope's list; 我的 and 分享給我 are one read (the person's view). */
export const machinesKey = (scope: MachineScope) => ["machines", scope === "all" ? "all" : "mine"];
export const loadMachines = (scope: MachineScope) => (signal: AbortSignal) =>
  listMachines(scope === "all" ? "all" : "mine", signal);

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
  const [requesting, setRequesting] = useState<Machine | null>(null);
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
    const inScope = all
      ? items
      : scope === "shared"
        ? items.filter((machine) => machineRelation(machine) === "shared")
        : items.filter((machine) => machine.mine);
    const shown = filterMachines(inScope, query);
    const shared = scope === "shared";
    const personal = shared && items.some((machine) => machine.mine && machine.kind === "PERSONAL");
    const lab = shared
      ? filterMachines(
          items.filter((m) => !m.mine && machineRelation(m) === "lab"),
          query,
        )
      : [];
    const toolbar = (inScope.length > 0 || (shared && (items.length > 0 || isNarrowed(query)))) && (
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: shared
            ? "搜尋機器、Mesh IP 或連接埠"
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
    const rows = (list: Machine[], label: string, detail?: (machine: Machine) => string) => (
      <Section label={label}>
        {list.map((machine) => (
          <MachineRow
            key={machine.id}
            machine={machine}
            nav={nav}
            detail={detail?.(machine)}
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
      const unmatched = !shown.length && !lab.length ? noMatch : null;
      const empty =
        inScope.length || isNarrowed(query) ? (
          unmatched
        ) : (
          <EmptyState
            title="尚無分享"
            info={
              lab.length
                ? "需要使用實驗室機器時，可以在下方請求存取。"
                : "其他成員分享的機器會列在這裡。"
            }
          />
        );
      content = (
        <>
          {personal ? (
            <SharedPorts
              machines={items}
              nav={nav}
              query={query}
              empty={empty}
              noMatch={unmatched}
            />
          ) : (
            empty
          )}
          {shown.length > 0 && rows(shown, "分享給我的機器", sharedDetail)}
          <LabMachines machines={lab} all={items} nav={nav} onRequest={setRequesting} />
        </>
      );
    } else
      content = !inScope.length ? (
        <EmptyState
          title="還沒有加入的機器"
          info={
            <>
              在電腦上執行 <code className={code}>hsulab connect machine add</code>
              ，或從筆電用 SSH 加入伺服器。
            </>
          }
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
        {requesting && (
          <RequestSheet
            machine={requesting}
            open
            onOpenChange={(open) => !open && setRequesting(null)}
          />
        )}
      </>
    );
  }
}

function MachineRow({
  machine,
  nav,
  detail,
  ownerOff = false,
}: {
  machine: Machine;
  nav: ConnectNav;
  /** Replaces the meta line (who owns it, what you may do). */
  detail?: string;
  /** 管理主控台: the personal machine's owner is no longer an active account. */
  ownerOff?: boolean;
}) {
  const state = presence(machine);
  const view = { name: "machine", machine: machine.name, page: "overview" } as const;
  const pending = machine.pendingRequestCount ?? 0;
  const meta = [
    pending > 0 && `${pending} 個請求`,
    machine.kind === "LAB" && "實驗室",
    detail ?? [machineMeta(machine), hasUpdate(machine) && "有新版本"].filter(Boolean).join(" · "),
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

/** 分享給我: whose it is, what you may do, and until when (from the full list view). */
export const sharedDetail = (machine: Machine) =>
  [
    machine.ownerName,
    machine.permissions.length ? `可${grantWordsFor(machine.permissions)}` : null,
    machine.canSign ? "你是簽署者" : null,
    machine.myGrantExpiresAt ? left(machine.myGrantExpiresAt) : null,
  ]
    .filter(Boolean)
    .join(" · ");

/** Leaves out the machines the viewer already reaches through the Mesh and has nothing else to do on. */
export function labRows(machines: Machine[], shared: readonly { id: string; connects: boolean }[]) {
  const reached = new Set(shared.filter((node) => node.connects).map((node) => node.id));
  return machines.filter((m) => m.permissions.length > 0 || m.canSign || !reached.has(m.id));
}

/**
 * D3: lab machines are listed to every member. Without access a row is only the name and 請求存取;
 * with access (an administrator's SSH, a grant, or the right to sign for it) it opens the machine.
 * A machine whose ports are already shared with the viewer's machines is in Mesh 分享 above, so it
 * asks for nothing here.
 */
function LabMachines({
  machines,
  all,
  nav,
  onRequest,
}: {
  machines: Machine[];
  /** Every listed machine: the viewer's own ones decide what the Mesh shares with them. */
  all: Machine[];
  nav: ConnectNav;
  onRequest: (machine: Machine) => void;
}) {
  const [network] = useNetwork();
  const snapshot = network.status === "ready" ? network.value : null;
  const lab = useMemo(
    () => labRows(machines, snapshot ? sharedTargets(snapshot, all) : []),
    [machines, all, snapshot],
  );
  if (!lab.length) return null;
  return (
    <Section caption="實驗室機器" className="mt-7">
      {lab.map((machine) =>
        machine.permissions.length || machine.canSign ? (
          <MachineRow
            key={machine.id}
            machine={machine}
            nav={nav}
            detail={
              machine.permissions.length ? `可${grantWordsFor(machine.permissions)}` : "可管理"
            }
          />
        ) : (
          <ValueRow
            key={machine.id}
            icon={machineIcon(machine.os)}
            label={machine.name}
            trailing={<RowButton onClick={() => onRequest(machine)}>請求存取</RowButton>}
          />
        ),
      )}
    </Section>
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
