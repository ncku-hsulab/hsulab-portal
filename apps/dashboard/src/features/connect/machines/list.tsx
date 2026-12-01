import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { ListToolbar } from "@/components/list-toolbar";
import { DataState, Notice, RefreshButton } from "@/components/page-layout";
import { Chip } from "@/components/resource-list";
import { Group } from "@/components/settings-page";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { useListQuery } from "@/hooks/use-list-query";
import { listMachines } from "../api/client";
import type { Machine } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { grantWordsFor, hasUpdate, left, machineMeta, presence } from "../lib/format";
import { useConnect } from "../lib/query";
import { LinkRowItem, Quiet, Rows, code, machineIcon } from "../lib/ui";
import { RequestSheet } from "../requests/request-sheet";
import type { MachineScope } from "../views";
import { filterMachines, isNarrowed, machineQueryDefaults, type MachineQuery } from "./filter";
import { needsPin, PortalKeyPinBanner } from "./portal-key-pin";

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
  const [machines, reload] = useConnect(machinesKey(all ? "all" : scope), loadMachines(scope));
  const [raw, setQuery] = useListQuery(machineQueryDefaults);
  const query = normalize(raw);
  const [requesting, setRequesting] = useState<Machine | null>(null);
  // Rows rise in once, on the first load; later tab switches and filters show them at once.
  const [settled, setSettled] = useState(machines.status === "ready");
  useEffect(() => {
    if (machines.status === "ready" && !settled) {
      const timer = window.setTimeout(() => setSettled(true), 600);
      return () => window.clearTimeout(timer);
    }
  }, [machines.status, settled]);

  if (machines.status !== "ready")
    return (
      <DataState
        status={machines.status}
        message={machines.status === "error" ? machines.message : undefined}
        onRetry={reload}
      />
    );
  const items = machines.value.items;
  const inScope = all
    ? items
    : scope === "shared"
      ? items.filter((machine) => !machine.mine && machine.permissions.length > 0)
      : items.filter((machine) => machine.mine);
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
      trailing={<RefreshButton onClick={reload} refreshing={machines.refreshing} />}
    />
  );
  const rows = (list: Machine[], label: string, detail?: (machine: Machine) => string) => (
    <Rows label={label}>
      {list.map((machine, index) => (
        <MachineRow
          key={machine.id}
          machine={machine}
          nav={nav}
          index={index}
          appear={!settled}
          detail={detail?.(machine)}
        />
      ))}
    </Rows>
  );
  const noMatch = (
    <Quiet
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
    >
      換個關鍵字、狀態或種類看看。
    </Quiet>
  );

  let content;
  if (all)
    content = !inScope.length ? (
      <Quiet title="還沒有任何機器">成員加入機器後會列在這裡。</Quiet>
    ) : !shown.length ? (
      noMatch
    ) : (
      <ByOwner machines={shown} nav={nav} appear={!settled} />
    );
  else if (scope === "shared")
    content = (
      <>
        {!inScope.length ? (
          <Quiet title="還沒有人分享機器給你">需要使用實驗室的伺服器時，可以在下方請求存取。</Quiet>
        ) : !shown.length ? (
          noMatch
        ) : (
          rows(shown, "分享給我的機器", sharedDetail)
        )}
        <LabMachines machines={items} onRequest={setRequesting} />
      </>
    );
  else
    content = !inScope.length ? (
      <Quiet
        title="還沒有加入的機器"
        action={
          <Button className="rounded-full" onClick={() => nav.go({ name: "add" })}>
            <Plus aria-hidden />
            加入機器
          </Button>
        }
      >
        在電腦上執行 <code className={code}>hsulab machine add</code>，或從筆電用 SSH 加入伺服器。
      </Quiet>
    ) : !shown.length ? (
      noMatch
    ) : (
      rows(shown, "我的機器")
    );

  return (
    <>
      {all && (
        <p className="-mt-2 mb-4 text-[13px] text-pretty text-muted-foreground">
          你可以查看所有機器、結束存取或移除機器；連線需擁有者允許。
        </p>
      )}
      {!machines.value.relayHealthy && (
        <Notice tone="warning" className="mb-4">
          連線服務異常，機器狀態可能不是最新。
        </Notice>
      )}
      <PortalKeyPinBanner machines={needsPin(items, viewer)} className="mb-4" />
      {toolbar}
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

function MachineRow({
  machine,
  nav,
  index,
  detail,
  appear,
}: {
  machine: Machine;
  nav: ConnectNav;
  index: number;
  /** Replaces the meta line (who owns it, what you may do). */
  detail?: string;
  appear: boolean;
}) {
  const state = presence(machine);
  const view = { name: "machine", machine: machine.name, page: "overview" } as const;
  const meta =
    detail ?? [machineMeta(machine), hasUpdate(machine) && "有新版本"].filter(Boolean).join(" · ");
  return (
    <LinkRowItem
      index={index}
      appear={appear}
      href={nav.href(view)}
      onOpen={() => nav.go(view)}
      icon={machineIcon(machine.os)}
      title={machine.name}
      trailing={
        <>
          {(machine.pendingRequestCount ?? 0) > 0 && (
            <Chip label={`${machine.pendingRequestCount} 個請求`} tone="warn" />
          )}
          {machine.kind === "LAB" && <Chip label="實驗室" tone="info" />}
          <StatusText label={state.label} tone={state.tone} />
        </>
      }
      meta={meta || undefined}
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

/** D3: lab machines are listed to every member, with only their name and 請求存取. */
function LabMachines({
  machines,
  onRequest,
}: {
  machines: Machine[];
  onRequest: (machine: Machine) => void;
}) {
  const lab = machines.filter(
    (machine) => !machine.mine && machine.permissions.length === 0 && machine.kind === "LAB",
  );
  if (!lab.length) return null;
  return (
    <div className="mt-8">
      <Group title="實驗室機器">
        <ul className="-mx-4 divide-y divide-border sm:mx-0">
          {lab.map((machine) => (
            <li key={machine.id} className="flex min-h-16 items-center gap-4 px-4 py-3 sm:px-3">
              <span className="min-w-0 flex-1 text-[15px] font-medium">{machine.name}</span>
              <Button
                variant="outline"
                className="h-9 rounded-full"
                onClick={() => onRequest(machine)}
              >
                請求存取
              </Button>
            </li>
          ))}
        </ul>
      </Group>
    </div>
  );
}

function ByOwner({
  machines,
  nav,
  appear,
}: {
  machines: Machine[];
  nav: ConnectNav;
  appear: boolean;
}) {
  const groups = new Map<string, Machine[]>();
  for (const machine of machines) {
    const owner = machine.mine ? "你" : (machine.ownerName ?? "其他成員");
    groups.set(owner, [...(groups.get(owner) ?? []), machine]);
  }
  return (
    <>
      {[...groups].map(([owner, owned]) => (
        <Group key={owner} title={owner}>
          <Rows label={`${owner} 的機器`}>
            {owned.map((machine, index) => (
              <MachineRow
                key={machine.id}
                machine={machine}
                nav={nav}
                index={index}
                appear={appear}
              />
            ))}
          </Rows>
        </Group>
      ))}
    </>
  );
}
