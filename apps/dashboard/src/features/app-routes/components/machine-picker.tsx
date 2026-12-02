import { Laptop, Plus, Server, Settings2, TriangleAlert } from "lucide-react";
import { InsetGroup, Row } from "@/components/inset-group";
import { EmptyState, Notice } from "@/components/page-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { getMachine, listMachines } from "@/features/connect/api/client";
import type { Machine } from "@/features/connect/api/types";
import { useConnect } from "@/features/connect/lib/query";
import { AppLink } from "@/lib/navigate";
import { ChoiceRows } from "@/components/choice-rows";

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
 * Picks the machine and the service a route goes to, offering only what one may attach: one's
 * own machines (or every machine for an admin in the console) and the services their policy
 * opens to public routes. With none yet, it says how to get one (加入機器) instead of leaving a
 * form that cannot succeed; when HsuLab Connect cannot be reached it returns null so the caller
 * can fall back to typing the machine ID.
 */
export function MachinePicker({
  target,
  scope,
  onChange,
  fallback,
  inset,
}: {
  target: MachineTarget;
  scope: MachineScope;
  onChange: (target: MachineTarget) => void;
  /** Shown instead when Connect is unreachable: the manual fields. */
  fallback: React.ReactNode;
  /** Inside a sheet: rounded groups. */
  inset?: boolean;
}) {
  const [machines] = useConnect(["machines", scope], (signal) => listMachines(scope, signal));
  const [detail] = useConnect(
    ["machine", target.machineId || null],
    (signal) => getMachine(target.machineId, signal),
    { enabled: target.machineId !== "" },
  );

  if (machines.status === "loading")
    return (
      <output className="mb-7 grid gap-2" aria-label="正在讀取機器">
        <Skeleton className="h-24 rounded-2xl" />
      </output>
    );
  if (machines.status === "error")
    return (
      <>
        <Notice tone="warning" className="mb-4">
          讀不到 Connect 的機器列表，請直接填機器 ID 與服務。
        </Notice>
        {fallback}
      </>
    );

  const candidates = attachableMachines(machines.value.items, scope);
  // A machine chosen earlier (or the route's current one) stays even when it is not listed.
  const chosen = candidates.find((machine) => machine.id === target.machineId);
  if (candidates.length === 0)
    return (
      <EmptyState
        icon={<Laptop />}
        title="沒有可以附加的機器"
        action={
          <Button asChild className="rounded-full">
            <AppLink href="/connect/add">
              <Plus aria-hidden />
              加入機器
            </AppLink>
          </Button>
        }
      />
    );

  const services = detail.status === "ready" ? detail.value.services : [];
  const open = services.filter((service) => service.publicRoute);
  const closed = services.filter((service) => !service.publicRoute);
  const servicesHref = chosen ? `/connect/m/${chosen.name}/services` : null;
  return (
    <>
      <InsetGroup
        caption="機器"
        inset={inset}
        info={scope === "all" ? "所有機器。" : "你擁有的機器。管理員在管理主控台可選所有機器。"}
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
      </InsetGroup>
      {target.machineId !== "" && (
        <InsetGroup
          caption="服務"
          inset={inset}
          info="機器政策裡開放公開路由的服務。"
          footnote={
            detail.status === "ready" && closed.length > 0 && open.length > 0
              ? `未開放：${closed.map((service) => service.name).join("、")}`
              : undefined
          }
        >
          {detail.status === "loading" ? (
            <li className="px-4 py-3">
              <Skeleton className="h-6 rounded-lg" />
            </li>
          ) : detail.status === "error" ? (
            <Row icon={TriangleAlert} label={detail.message} />
          ) : open.length === 0 ? (
            <>
              <Row
                icon={TriangleAlert}
                label="沒有開放公開路由的服務"
                detail={
                  closed.length
                    ? `未開放：${closed.map((service) => service.name).join("、")}`
                    : undefined
                }
              />
              {servicesHref && <Row icon={Settings2} label="開放服務" action href={servicesHref} />}
            </>
          ) : (
            <>
              <ChoiceRows
                name="route-service"
                value={target.service}
                onChange={(service) => onChange({ ...target, service })}
                options={open.map((service) => ({
                  value: service.name,
                  label: <span className="font-mono">{service.name}</span>,
                  hint: [
                    service.protocol,
                    `埠 ${service.port}`,
                    service.routes.length ? `${service.routes.length} 條路由` : null,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                }))}
              />
              {closed.length > 0 && servicesHref && (
                <Row icon={Settings2} label="開放其他服務" action href={servicesHref} />
              )}
            </>
          )}
        </InsetGroup>
      )}
    </>
  );
}
