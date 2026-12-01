import { Laptop, Plus, Server } from "lucide-react";
import { EmptyState, Notice } from "@/components/page-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { getMachine, listMachines } from "@/features/connect/api/client";
import type { Machine } from "@/features/connect/api/types";
import { useConnect } from "@/features/connect/lib/query";
import { AppLink } from "@/lib/navigate";
import { ChoiceList, Field } from "@/components/settings-page";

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
}: {
  target: MachineTarget;
  scope: MachineScope;
  onChange: (target: MachineTarget) => void;
  /** Shown instead when Connect is unreachable: the manual fields. */
  fallback: React.ReactNode;
}) {
  const [machines] = useConnect(["machines", scope], (signal) => listMachines(scope, signal));
  const [detail] = useConnect(
    ["machine", target.machineId || null],
    (signal) => getMachine(target.machineId, signal),
    { enabled: target.machineId !== "" },
  );

  if (machines.status === "loading")
    return (
      <output className="grid gap-2" aria-label="正在讀取機器">
        {[0, 1].map((key) => (
          <Skeleton key={key} className="h-16 rounded-2xl" />
        ))}
      </output>
    );
  if (machines.status === "error")
    return (
      <>
        <Notice tone="warning">
          暫時讀不到 HsuLab Connect 的機器列表（{machines.message}）。可以直接貼上機器 ID
          與服務名稱。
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
        title="還沒有可以附加的機器"
        description={
          scope === "all"
            ? "HsuLab Connect 裡還沒有任何機器。先把電腦或伺服器加入，再回來選它的服務。"
            : "只有機器的擁有者或管理員可以把路由接到機器上的服務。先把你的電腦或伺服器加入 HsuLab Connect。"
        }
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
  return (
    <>
      <Field label="機器" info="只列出你可以附加路由的機器：自己的機器，管理員可選所有機器。">
        <ChoiceList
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
      </Field>
      {target.machineId !== "" && (
        <Field label="服務" info="機器政策裡開放公開路由的服務。">
          {detail.status === "loading" ? (
            <Skeleton className="h-16 rounded-2xl" />
          ) : detail.status === "error" ? (
            <Notice tone="error">{detail.message}</Notice>
          ) : open.length === 0 ? (
            <Notice tone="warning">
              {chosen?.name ?? "這台機器"}還沒有開放公開路由的服務。
              {closed.length > 0 &&
                `（${closed.map((service) => service.name).join("、")} 未開放）`}
              到機器的「服務」開放後再回來選。
            </Notice>
          ) : (
            <ChoiceList
              name="route-service"
              value={target.service}
              onChange={(service) => onChange({ ...target, service })}
              options={open.map((service) => ({
                value: service.name,
                label: service.name,
                hint: `${service.protocol} · 埠 ${service.port}${service.routes.length ? ` · 已有 ${service.routes.length} 條路由` : ""}`,
              }))}
            />
          )}
          {detail.status === "ready" && closed.length > 0 && open.length > 0 && (
            <p className="px-1 text-[13px] text-muted-foreground">
              未開放公開路由：{closed.map((service) => service.name).join("、")}
              {chosen && (
                <>
                  {" · "}
                  <AppLink
                    href={`/connect/m/${chosen.name}/services`}
                    className="text-link underline-offset-4 hover:underline"
                  >
                    到機器的「服務」開放
                  </AppLink>
                </>
              )}
            </p>
          )}
        </Field>
      )}
    </>
  );
}
