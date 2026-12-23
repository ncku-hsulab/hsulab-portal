import { Laptop, Plus, Server, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { ActionRow, FieldRow, insetControl, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { NumberInput } from "@ncku-hsulab/ui/number-input";
import { EmptyState, Notice } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import { RowSkeleton, rowSkeletonShapes } from "@ncku-hsulab/ui/skeleton";
import { getMachine, listMachines } from "@/features/connect/api/client";
import type { Machine, MachineDetail } from "@/features/connect/api/types";
import type { ConnectNav, Viewer } from "@/features/connect/connect-page";
import { AddMachineBody } from "@/features/connect/enroll/add-page";
import { EnrollPage } from "@/features/connect/enroll/enroll-page";
import { hasReported, JoinPending } from "@/features/connect/enroll/join-words";
import { canSignMesh } from "@/features/connect/machines/mesh-read";
import { isUrlPort, serviceForPort, urlServices } from "@/features/connect/machines/url-access";
import { STREAM_DOWN_REFRESH_MS, useConnect } from "@/features/connect/lib/query";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { PageState } from "@ncku-hsulab/ui/loading";
import { CeremonyOverlay } from "@ncku-hsulab/ui/full-screen";

/**
 * Whose machines a route may be attached to: the server lets a machine's owner or an admin
 * attach a route (`machine_owner_required`). In 我的工作區 that is one's own machines; in
 * 管理主控台 every machine.
 */
export type MachineScope = "mine" | "all";

/** `port`: a port typed here, whose service may not exist on the machine yet. */
export type MachineTarget = { machineId: string; service: string; port?: number | undefined };

/** Machines one may attach a route to, from the same read as Connect's own list. */
export function attachableMachines(items: readonly Machine[], scope: MachineScope): Machine[] {
  return items
    .filter((machine) => scope === "all" || machine.mine)
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}

/**
 * Where leaving the signing ceremony goes: once a machine was added, every exit (完成, Esc, the
 * link to it) selects it; before that, 取消 goes back to the instructions and nothing is selected.
 */
export function afterCeremony(
  view: { name: string },
  added: string | null,
): { adding: null | "add"; joined: string | null } {
  if (added !== null) return { adding: null, joined: added };
  return { adding: view.name === "add" ? "add" : null, joined: null };
}

/**
 * Picks the machine and the service a 自架服務 goes to, offering only what one may attach: one's
 * own machines (or every machine for an admin in the console), online first, then one of the
 * machine's HTTP services or a typed port.
 *
 * With a `viewer` (the create flow), 加入機器 (its instructions, then its signing ceremony) runs
 * right here and the new machine is selected; without one (a route's settings) it is a link to
 * Connect. When HsuLab Connect cannot be reached it shows `fallback` (typing the machine ID).
 */
export function MachinePicker({
  target,
  scope,
  onChange,
  fallback,
  viewer,
  onTyping,
}: {
  target: MachineTarget;
  scope: MachineScope;
  onChange: (target: MachineTarget) => void;
  /** Shown instead when Connect is unreachable: the manual fields. */
  fallback: React.ReactNode;

  /** Who is adding (the create flow): a machine is added without leaving it. */
  viewer?: Viewer;
  /** Whether 加入機器 holds a typed code, which closing the flow would drop. */
  onTyping?: (typing: boolean) => void;
}) {
  // 加入機器 inside the flow: its instructions, then (with a code) the signing ceremony.
  const [adding, setAdding] = useState<null | "add" | { code: string }>(null);
  // Leaving the ceremony, focus comes back here (what opened it is gone): the add group, or the
  // picker itself once a machine was added.
  const addGroup = useRef<HTMLDivElement>(null);
  const pickerRoot = useRef<HTMLDivElement>(null);
  const ceremony = typeof adding === "object" && adding !== null;
  const wasCeremony = useRef(false);
  useEffect(() => {
    if (wasCeremony.current && !ceremony)
      (addGroup.current ?? pickerRoot.current)?.focus({ preventScroll: true });
    wasCeremony.current = ceremony;
  }, [ceremony]);
  // A machine just added (by name), selected once the list shows it.
  const [joined, setJoined] = useState<string | null>(null);
  // The machine the open ceremony has added; selected only once its result screen is left.
  const added = useRef<string | null>(null);
  const leaveCeremony = (view: { name: string }) => {
    const next = afterCeremony(view, added.current);
    added.current = null;
    setAdding(next.adding);
    if (next.joined === null) return;
    setJoined(next.joined);
    reloadMachines();
  };
  const [machines, reloadMachines] = useConnect(
    ["machines", scope],
    (signal) => listMachines(scope, signal),
    // While 加入機器 is open (從電腦 and 批次 finish in a terminal), the list follows it.
    {
      refreshMs: adding === "add" || joined ? 3000 : undefined,
      fallbackMs: STREAM_DOWN_REFRESH_MS,
    },
  );
  const [detail] = useConnect(
    ["machine", target.machineId || null],
    (signal) => getMachine(target.machineId, signal),
    { enabled: target.machineId !== "" },
  );
  const candidates =
    machines.status === "ready" ? attachableMachines(machines.value.items, scope) : [];
  // The machines there when 加入機器 opened: one that is not among them is the new one.
  const [baseline, setBaseline] = useState<Set<string> | null>(null);
  const ids = candidates.map((machine) => machine.id).join(",");
  const startAdding = () => {
    setBaseline(new Set(candidates.map((machine) => machine.id)));
    setAdding("add");
  };

  // Select the machine just added: by name after the ceremony, or the first new one in the list.
  useEffect(() => {
    const fresh = candidates.find(
      (machine) =>
        (joined !== null && machine.name === joined) ||
        (adding === "add" && baseline !== null && !baseline.has(machine.id)),
    );
    if (!fresh) return;
    onChange({ machineId: fresh.id, service: "", port: undefined });
    setAdding(null);
    setJoined(null);
    setBaseline(null);
    // `candidates` and `onChange` are new every render; `ids` stands for the list.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, joined, adding, baseline]);

  const loading = machines.status === "loading";
  if (machines.status === "error")
    return (
      <>
        <Notice tone="warning" className="mb-4">
          讀不到 Connect 的機器列表，請直接填機器 ID 與服務。
        </Notice>
        {fallback}
      </>
    );

  if (viewer && adding !== null)
    return typeof adding === "object" ? (
      // The ceremony is a full-screen step of its own, over 新增應用's dialog (a layer of the
      // same stack, so focus and taps reach it); its exits, and Esc, come back here.
      <CeremonyOverlay open busy={false} onCancel={() => leaveCeremony({ name: "add" })}>
        <EnrollPage
          code={adding.code}
          viewer={viewer}
          nav={enrollNav(leaveCeremony)}
          onAdded={(machine) => {
            added.current = machine;
          }}
        />
      </CeremonyOverlay>
    ) : (
      <div
        ref={addGroup}
        tabIndex={-1}
        role="group"
        aria-labelledby="route-add-machine"
        className="outline-none"
      >
        <div className="mb-1.5 flex min-h-7 items-end justify-between gap-3 sm:px-4">
          <h3 id="route-add-machine" className="text-[13px] font-medium text-muted-foreground">
            加入機器
          </h3>
          {candidates.length > 0 && (
            <button
              type="button"
              onClick={() => setAdding(null)}
              className="-my-2 inline-flex min-h-11 items-center gap-1 text-[13px] text-primary"
            >
              <X className="size-3.5" aria-hidden />
              取消
            </button>
          )}
        </div>
        <AddMachineBody
          isAdmin={viewer.isAdmin}
          form={false}
          onCode={(code) => setAdding({ code })}
          onTyping={onTyping}
        />
        <p className="mb-6 px-4 text-[13px] text-muted-foreground">加入後會自動選好這台機器。</p>
      </div>
    );

  const chosen = candidates.find((machine) => machine.id === target.machineId);
  if (!loading && candidates.length === 0)
    return (
      <EmptyState
        icon={<Laptop />}
        title={
          viewer
            ? "機器要先安裝 Connect，在這裡就能加入。"
            : "還沒有機器；要先安裝 Connect 並加入。"
        }
        action={
          viewer ? (
            <Button type="button" className="rounded-full" onClick={startAdding}>
              <Plus aria-hidden />
              加入機器
            </Button>
          ) : (
            <Button asChild className="rounded-full">
              <AppLink href="/connect/add">
                <Plus aria-hidden />
                加入機器
              </AppLink>
            </Button>
          )
        }
      />
    );

  // Signed but not answered on its terminal yet: it is not offline, it has not joined.
  const waiting = chosen && !hasReported(chosen);
  const offline = chosen && !waiting && !chosen.online;
  return (
    <div ref={pickerRoot} tabIndex={-1} className="outline-none">
      <Section
        caption="機器"
        info={scope === "all" ? "所有機器。" : "你擁有的機器。管理員在管理主控台可選所有機器。"}
        footer={
          waiting
            ? `${chosen.name} 還沒加入，要回到它的終端機完成。`
            : offline
              ? `${chosen.name} 目前離線；上線後就會開始運作。`
              : undefined
        }
      >
        {/* Loading and ready are one PageState inside the group: the caption stays. */}
        <PageState
          status={loading ? "loading" : "ready"}
          label="正在讀取機器"
          skeleton={[0, 1].map((index) => (
            <RowSkeleton key={index} index={index} leading="icon" detail />
          ))}
        >
          <ChoiceRows
            name="route-machine"
            value={target.machineId}
            onChange={(machineId) => {
              // Picking one by hand wins over the added machine still on its way.
              setJoined(null);
              onChange({ machineId, service: "", port: undefined });
            }}
            options={candidates.map((machine) => ({
              value: machine.id,
              label: machine.name,
              hint: [
                machine.online ? "線上" : hasReported(machine) ? "離線" : "等待加入",
                machine.kind === "LAB" ? "實驗室" : "個人",
                !machine.mine && machine.ownerName ? machine.ownerName : null,
              ]
                .filter(Boolean)
                .join(" · "),
              icon: machine.kind === "LAB" ? Server : Laptop,
            }))}
          />
        </PageState>
        {viewer && !loading && (
          <ActionRow icon={Plus} label="加入另一台機器" onClick={startAdding} />
        )}
      </Section>
      {waiting && <JoinPending key={`join-${chosen.id}`} machine={chosen} />}
      {!loading && target.machineId !== "" && (
        <ServiceRows key={target.machineId} target={target} onChange={onChange} detail={detail} />
      )}
    </div>
  );
}

/** A ConnectNav for the enrol ceremony when it runs inside another flow: every exit calls `exit`. */
function enrollNav(exit: (view: { name: string }) => void): ConnectNav {
  const leave = (view: unknown) => exit(view as { name: string });
  return {
    go: leave,
    replace: leave,
    back: leave,
    href: () => "",
    scope: "workspace",
  };
}

/** The machine's services, once they are read. */
function ServiceRows({
  target,
  onChange,
  detail,
}: {
  target: MachineTarget;
  onChange: (target: MachineTarget) => void;
  detail: ReturnType<typeof useConnect<MachineDetail>>[0];
}) {
  // Loading and ready are one PageState: a placeholder that appeared keeps its minimum and the
  // service rows fade in over it.
  return (
    <PageState
      status={detail.status === "loading" ? "loading" : "ready"}
      label="正在讀取服務"
      skeleton={
        <Section caption="服務">
          {[0, 1].map((index) => (
            <RowSkeleton key={index} index={index} {...rowSkeletonShapes.value} />
          ))}
        </Section>
      }
    >
      {detail.status === "error" ? (
        <Section caption="服務">
          <ValueRow icon={TriangleAlert} label={detail.message} />
        </Section>
      ) : detail.status !== "ready" ? null : (
        <ServiceChoices target={target} onChange={onChange} machine={detail.value} />
      )}
    </PageState>
  );
}

function serviceHint(service: MachineDetail["services"][number]) {
  return [
    `連接埠 ${service.port}`,
    service.routes.length ? `${service.routes.length} 個自架服務` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The choice that is not a service: a port typed here (no service name can hold a space). */
const OTHER = "other port";

/**
 * Where the URL goes: one of the machine's HTTP services, or a typed port. Nothing is signed or
 * changed here; what is still missing is allowed in one step when the whole form is saved. Who may
 * not sign picks among what is already open.
 */
export function ServiceChoices({
  target,
  onChange,
  machine,
}: {
  target: MachineTarget;
  onChange: (target: MachineTarget) => void;
  machine: MachineDetail;
}) {
  const canSign = canSignMesh(machine);
  const services = urlServices(machine).filter((service) => canSign || service.publicRoute);
  const known = services.some((service) => service.name === target.service);
  // A port typed before (this step was left and opened again), or nothing else to pick.
  const [typing, setTyping] = useState(target.port !== undefined && !known);
  const [port, setPort] = useState(target.port === undefined ? "" : String(target.port));
  const other = canSign && (typing || services.length === 0);
  const pick = (service: string) => {
    setTyping(service === OTHER);
    if (service === OTHER) setPort("");
    onChange({
      machineId: target.machineId,
      service: service === OTHER ? "" : service,
      port: undefined,
    });
  };
  const type = (text: string) => {
    setPort(text);
    const number = Number(text);
    const found = isUrlPort(number) ? serviceForPort(machine, number) : null;
    onChange({
      machineId: target.machineId,
      service: found?.name ?? "",
      port: found ? number : undefined,
    });
  };
  const found = other && isUrlPort(Number(port)) ? serviceForPort(machine, Number(port)) : null;
  return (
    <Section
      caption="服務"
      info="網址會連到這台機器上的這個 HTTP 服務。儲存時會一次確認需要的權限。"
      footer={
        !canSign
          ? `其他連接埠要由${machine.kind === "LAB" ? "管理員" : (machine.ownerName ?? "擁有者")}允許。`
          : other && Number(port) === 22
            ? "22 是 SSH，不能開放成網址。"
            : other && port !== "" && !found
              ? "連接埠須介於 1 到 65535。"
              : found?.exists
                ? `使用現有的服務 ${found.name}。`
                : undefined
      }
    >
      {services.length > 0 && (
        <ChoiceRows
          name="route-service"
          value={other ? OTHER : target.service}
          onChange={pick}
          options={[
            ...services.map((service) => ({
              value: service.name,
              label: <span className="font-mono">{service.name}</span>,
              hint: serviceHint(service),
            })),
            ...(canSign ? [{ value: OTHER, label: "其他連接埠" }] : []),
          ]}
        />
      )}
      {other && (
        <FieldRow id="route-service-port" label="連接埠">
          <NumberInput
            id="route-service-port"
            min={1}
            max={65535}
            value={port}
            onChange={type}
            placeholder="8888"
            className={insetControl}
          />
        </FieldRow>
      )}
      {services.length === 0 && !canSign && <ValueRow label="沒有可以使用的服務" disabled />}
    </Section>
  );
}
