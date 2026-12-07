import { Laptop, Plus, Server, Settings2, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { ActionRow, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState, Notice } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import { RowSkeleton, rowSkeletonShapes } from "@ncku-hsulab/ui/skeleton";
import { getMachine, listMachines } from "@/features/connect/api/client";
import type { Machine, MachineDetail } from "@/features/connect/api/types";
import type { ConnectNav, Viewer } from "@/features/connect/connect-page";
import { AddMachineBody } from "@/features/connect/enroll/add-page";
import { EnrollPage } from "@/features/connect/enroll/enroll-page";
import { CeremonyOverlay } from "@/features/connect/lib/ceremony";
import { usePolicySigner } from "@/features/connect/machines/policy-signer";
import { PublishSheet } from "@/features/connect/machines/services";
import { useConnect } from "@/features/connect/lib/query";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { PageState } from "@ncku-hsulab/ui/loading";

/**
 * Whose machines a route may be attached to: the server lets a machine's owner or an admin
 * attach a route (`machine_owner_required`). In 我的工作區 that is one's own machines; in
 * 管理主控台 every machine.
 */
export type MachineScope = "mine" | "all";

export type MachineTarget = { machineId: string; service: string };

/** Machines one may attach a route to, from the same read as Connect's own list. */
export function attachableMachines(items: readonly Machine[], scope: MachineScope): Machine[] {
  return items
    .filter((machine) => scope === "all" || machine.mine)
    .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
}

/**
 * Picks the machine and the service a 自架服務 goes to, offering only what one may attach: one's
 * own machines (or every machine for an admin in the console), online first, and the services
 * their policy opens to 自架服務.
 *
 * With a `viewer` (the create flow), what is missing is added right here, never on the Connect
 * page: 加入機器 (its instructions, then its signing ceremony) and 公開服務, each selected once
 * it exists. Without one (a route's settings) those are links to Connect. When HsuLab Connect
 * cannot be reached it shows `fallback` (typing the machine ID).
 */
export function MachinePicker({
  target,
  scope,
  onChange,
  fallback,
  viewer,
}: {
  target: MachineTarget;
  scope: MachineScope;
  onChange: (target: MachineTarget) => void;
  /** Shown instead when Connect is unreachable: the manual fields. */
  fallback: React.ReactNode;

  /** Who is adding (the create flow): machines and services are added without leaving it. */
  viewer?: Viewer;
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
  const [machines, reloadMachines] = useConnect(
    ["machines", scope],
    (signal) => listMachines(scope, signal),
    // While 加入機器 is open (the SSH way finishes on the laptop), the list follows it.
    { refreshMs: adding === "add" || joined ? 3000 : undefined },
  );
  const [detail, reloadDetail] = useConnect(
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
    onChange({ machineId: fresh.id, service: "" });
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
      <CeremonyOverlay open busy={false} onCancel={() => setAdding("add")}>
        <EnrollPage
          code={adding.code}
          viewer={viewer}
          nav={enrollNav((view) => {
            if (view.name === "machine") {
              setJoined(view.machine ?? null);
              setAdding(null);
              reloadMachines();
            } else setAdding(view.name === "add" ? "add" : null);
          })}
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
        />
        <p className="mb-6 px-4 text-[13px] text-muted-foreground">
          用 SSH 加入時，機器上線後會自動選好。
        </p>
      </div>
    );

  const chosen = candidates.find((machine) => machine.id === target.machineId);
  if (!loading && candidates.length === 0)
    return (
      <EmptyState
        icon={<Laptop />}
        title="還沒有機器"
        info="在機器上裝 hsulabd 並加入，就能把它的服務開放成自架服務。"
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

  const offline = chosen && !chosen.online;
  return (
    <div ref={pickerRoot} tabIndex={-1} className="outline-none">
      <Section
        caption="機器"
        info={scope === "all" ? "所有機器。" : "你擁有的機器。管理員在管理主控台可選所有機器。"}
        footer={offline ? `${chosen.name} 目前離線；上線後就會開始運作。` : undefined}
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
            onChange={(machineId) => onChange({ machineId, service: "" })}
            options={candidates.map((machine) => ({
              value: machine.id,
              label: machine.name,
              hint: [
                machine.online ? "線上" : "離線",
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
      {!loading && target.machineId !== "" && (
        <ServiceRows
          target={target}
          onChange={onChange}
          detail={detail}
          inFlow={Boolean(viewer)}
          servicesHref={chosen ? `/connect/m/${chosen.name}/services` : null}
          reload={reloadDetail}
        />
      )}
    </div>
  );
}

/** A ConnectNav for the enrol ceremony when it runs inside another flow: every exit calls `exit`. */
function enrollNav(exit: (view: { name: string; machine?: string }) => void): ConnectNav {
  const leave = (view: unknown) => exit(view as { name: string; machine?: string });
  return {
    go: leave,
    replace: leave,
    back: leave,
    href: () => "",
    scope: "workspace",
    crumbs: (levels) => levels,
  };
}

/**
 * The machine's services open to 自架服務, to pick one. In the create flow, a closed service is
 * opened by signing (允許自架服務指向它) and a new port is published, both without leaving it.
 */
function ServiceRows({
  target,
  onChange,
  detail,
  inFlow,
  servicesHref,
  reload,
}: {
  target: MachineTarget;
  onChange: (target: MachineTarget) => void;
  detail: ReturnType<typeof useConnect<MachineDetail>>[0];
  inFlow: boolean;
  servicesHref: string | null;
  reload: () => void;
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
      ) : detail.status !== "ready" ? null : inFlow ? (
        <FlowServiceRows
          target={target}
          onChange={onChange}
          machine={detail.value}
          reload={reload}
        />
      ) : (
        <LinkedServiceRows
          target={target}
          onChange={onChange}
          machine={detail.value}
          servicesHref={servicesHref}
        />
      )}
    </PageState>
  );
}

function serviceHint(service: MachineDetail["services"][number]) {
  return [
    service.protocol,
    `埠 ${service.port}`,
    service.routes.length ? `${service.routes.length} 個自架服務` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The create flow's services: open ones to pick, closed ones and new ports added in place. */
function FlowServiceRows({
  target,
  onChange,
  machine,
  reload,
}: {
  target: MachineTarget;
  onChange: (target: MachineTarget) => void;
  machine: MachineDetail;
  reload: () => void;
}) {
  const [publishing, setPublishing] = useState(false);
  const signer = usePolicySigner(machine);
  const services = machine.services;
  const open = services.filter((service) => service.publicRoute);
  const closed = services.filter((service) => !service.publicRoute && service.protocol === "HTTP");
  const canSign = machine.canSign !== false;
  return (
    <>
      <Section
        caption="服務"
        info="機器上允許自架服務指向的服務。"
        footer={canSign ? undefined : "只有機器的擁有者或簽署者可以開放服務。"}
      >
        {open.length > 0 && (
          <ChoiceRows
            name="route-service"
            value={target.service}
            onChange={(service) => onChange({ ...target, service })}
            options={open.map((service) => ({
              value: service.name,
              label: <span className="font-mono">{service.name}</span>,
              hint: serviceHint(service),
            }))}
          />
        )}
        {canSign &&
          closed.map((service) => (
            <ActionRow
              key={service.name}
              icon={Settings2}
              label={`開放 ${service.name}`}
              detail={`${serviceHint(service)} · 需要簽署`}
              onClick={() =>
                signer.sign(`允許自架服務指向 ${service.name}`, {
                  kind: "set-public-route",
                  name: service.name,
                  value: true,
                })
              }
            />
          ))}
        {canSign && (
          <ActionRow icon={Plus} label="其他連接埠" onClick={() => setPublishing(true)} />
        )}
        {open.length === 0 && !canSign && <ValueRow label="沒有開放給自架服務的服務" disabled />}
      </Section>
      {signer.sheet}
      <PublishSheet
        open={publishing}
        onOpenChange={setPublishing}
        machine={machine}
        taken={services.map((service) => service.name)}
        forRoute
        onPublished={(service) => {
          reload();
          onChange({ ...target, service });
        }}
      />
    </>
  );
}

/** A route's settings: the open services to pick, and a link to Connect for the rest. */
function LinkedServiceRows({
  target,
  onChange,
  machine,
  servicesHref,
}: {
  target: MachineTarget;
  onChange: (target: MachineTarget) => void;
  machine: MachineDetail;
  servicesHref: string | null;
}) {
  const open = machine.services.filter((service) => service.publicRoute);
  const closed = machine.services.filter((service) => !service.publicRoute);
  return (
    <Section
      caption="服務"
      info="機器上允許自架服務指向的服務。"
      footer={
        closed.length > 0 && open.length > 0
          ? `未開放：${closed.map((service) => service.name).join("、")}`
          : undefined
      }
    >
      {open.length === 0 ? (
        <ValueRow
          icon={TriangleAlert}
          label="沒有開放給自架服務的服務"
          detail={
            closed.length
              ? `未開放：${closed.map((service) => service.name).join("、")}`
              : undefined
          }
        />
      ) : (
        <ChoiceRows
          name="route-service"
          value={target.service}
          onChange={(service) => onChange({ ...target, service })}
          options={open.map((service) => ({
            value: service.name,
            label: <span className="font-mono">{service.name}</span>,
            hint: serviceHint(service),
          }))}
        />
      )}
      {servicesHref && (
        <NavigationRow
          icon={Settings2}
          title={open.length ? "開放其他服務" : "開放服務"}
          action
          href={servicesHref}
        />
      )}
    </Section>
  );
}
