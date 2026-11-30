import { Inbox, Plus } from "lucide-react";
import { useState } from "react";
import { Chip } from "@/components/resource-list";
import { DataState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import { Group } from "@/components/settings-page";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { listMachines, listRequests } from "../api/client";
import type { Machine } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { grantWordsFor, hasUpdate, left, machineMeta, presence } from "../lib/format";
import { useConnect } from "../lib/query";
import { LinkRowItem, LinkTabs, Quiet, Rows, code, machineIcon } from "../lib/ui";
import { RequestSheet } from "../requests/request-sheet";
import { needsPin, PortalKeyPinBanner } from "./portal-key-pin";
import { connectPath, type MachineScope } from "../views";

/** 機器 (proposal §2.1): find a machine and see at a glance whether it is up. */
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
  const [machines, reload] = useConnect(["machines", all ? "all" : "mine"], (signal) =>
    listMachines(all ? "all" : "mine", signal),
  );
  const [incoming] = useConnect(["requests", "incoming"], (signal) =>
    listRequests("incoming", signal),
  );
  const [requesting, setRequesting] = useState<Machine | null>(null);
  const pending =
    incoming.status === "ready"
      ? incoming.value.filter((request) => request.status === "PENDING").length
      : 0;

  const tabs = [
    {
      value: "mine" as const,
      label: "我的",
      href: connectPath({ name: "machines", scope: "mine" }),
    },
    {
      value: "shared" as const,
      label: "分享給我",
      href: connectPath({ name: "machines", scope: "shared" }),
    },
    ...(viewer.isAdmin
      ? [
          {
            value: "all" as const,
            label: "全部",
            href: connectPath({ name: "machines", scope: "all" }),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeader
        title="HsuLab Connect"
        description="你的電腦與實驗室伺服器：連線方式、誰可以使用，以及即時狀態。"
        actions={
          <>
            <Button asChild variant="ghost" className="h-10 rounded-full">
              <a
                href={connectPath({ name: "requests", box: "incoming" })}
                onClick={(event) => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey) return;
                  event.preventDefault();
                  nav.go({ name: "requests", box: "incoming" });
                }}
              >
                <Inbox aria-hidden />
                存取請求
                {pending > 0 && (
                  <span className="ml-0.5 rounded-full bg-marker px-1.5 text-[12px] font-semibold text-foreground tabular-nums">
                    {pending}
                  </span>
                )}
              </a>
            </Button>
            <Button className="h-10 rounded-full" onClick={() => nav.go({ name: "add" })}>
              <Plus aria-hidden />
              加入機器
            </Button>
          </>
        }
      />
      <div className="flex items-start justify-between gap-2">
        <LinkTabs
          id="machine-scope"
          label="機器範圍"
          tabs={tabs}
          value={all ? "all" : scope === "all" ? "mine" : scope}
          onChange={(next) => nav.replace({ name: "machines", scope: next })}
        />
        <RefreshButton
          onClick={reload}
          refreshing={machines.status === "ready" && machines.refreshing}
        />
      </div>
      {all && (
        <p className="-mt-2 mb-5 text-[13px] text-pretty text-muted-foreground">
          你可以查看所有機器、結束存取或移除機器；連線需擁有者允許。
        </p>
      )}
      {machines.status === "ready" && !machines.value.relayHealthy && (
        <Notice tone="warning" className="mb-4">
          連線服務異常，機器狀態可能不是最新。
        </Notice>
      )}
      {machines.status === "ready" && (
        <PortalKeyPinBanner machines={needsPin(machines.value.items, viewer)} className="mb-4" />
      )}
      {machines.status !== "ready" ? (
        <DataState
          status={machines.status}
          message={machines.status === "error" ? machines.message : undefined}
          onRetry={reload}
        />
      ) : all ? (
        <ByOwner machines={machines.value.items} nav={nav} />
      ) : scope === "shared" ? (
        <Shared machines={machines.value.items} nav={nav} onRequest={setRequesting} />
      ) : (
        <Mine machines={machines.value.items.filter((machine) => machine.mine)} nav={nav} />
      )}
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
}: {
  machine: Machine;
  nav: ConnectNav;
  index: number;
  /** Replaces the meta line (who owns it, what you may do). */
  detail?: string;
}) {
  const state = presence(machine);
  const view = { name: "machine", machine: machine.name, page: "overview" } as const;
  const meta =
    detail ?? [machineMeta(machine), hasUpdate(machine) && "有新版本"].filter(Boolean).join(" · ");
  return (
    <LinkRowItem
      index={index}
      href={connectPath(view)}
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

function Mine({ machines, nav }: { machines: Machine[]; nav: ConnectNav }) {
  if (!machines.length)
    return (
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
    );
  return (
    <Rows label="我的機器">
      {machines.map((machine, index) => (
        <MachineRow key={machine.id} machine={machine} nav={nav} index={index} />
      ))}
    </Rows>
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

function Shared({
  machines,
  nav,
  onRequest,
}: {
  machines: Machine[];
  nav: ConnectNav;
  onRequest: (machine: Machine) => void;
}) {
  const shared = machines.filter((machine) => !machine.mine && machine.permissions.length > 0);
  // D3: lab machines are listed to every member, with only their name and 請求存取.
  const lab = machines.filter(
    (machine) => !machine.mine && machine.permissions.length === 0 && machine.kind === "LAB",
  );
  return (
    <>
      {shared.length ? (
        <Rows label="分享給我的機器">
          {shared.map((machine, index) => (
            <MachineRow
              key={machine.id}
              machine={machine}
              nav={nav}
              index={index}
              detail={sharedDetail(machine)}
            />
          ))}
        </Rows>
      ) : (
        <Quiet title="還沒有人分享機器給你">需要使用實驗室的伺服器時，可以在下方請求存取。</Quiet>
      )}
      {lab.length > 0 && (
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
      )}
    </>
  );
}

function ByOwner({ machines, nav }: { machines: Machine[]; nav: ConnectNav }) {
  if (!machines.length) return <Quiet title="還沒有任何機器" />;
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
              <MachineRow key={machine.id} machine={machine} nav={nav} index={index} />
            ))}
          </Rows>
        </Group>
      ))}
    </>
  );
}
