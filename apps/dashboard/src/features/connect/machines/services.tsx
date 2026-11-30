import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@/components/deletion-review";
import { Breakable, Chip } from "@/components/resource-list";
import { Field, Group, settingsInput, SwitchRow } from "@/components/settings-page";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { CopyButton } from "@/features/nas/copy-button";
import { errorMessage } from "@/lib/errors";
import { setServiceMount, uploadPolicy } from "../api/client";
import type { Service } from "../api/types";
import { isDnsLabel, serviceAddress } from "../lib/format";
import { useConnectRefresh } from "../lib/query";
import { Quiet, Terminal, code } from "../lib/ui";
import { announceApplied } from "../signing/review";
import { SigningSheet } from "../signing/signing-sheet";
import { policyPreparer } from "../signing/use-signing";
import { MachineHeader, namesFor, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";

/** 服務 (proposal §2.3): which ports are reachable through Connect, and by whom. */
export function ServicesPage({ machine, role, nav }: MachineProps) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Service | null>(null);
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const refresh = useConnectRefresh();
  const services = effectivePolicy(machine).services;

  return (
    <>
      <MachineHeader
        machine={machine}
        nav={nav}
        title="服務"
        description={
          role.grantee
            ? "你可以使用的服務。開著「掛載到我的電腦」時，用下面的名稱就能連到。"
            : "公開後，你分享的人可以用名稱連到它；只有公開的連接埠可以使用。"
        }
        actions={
          role.sign ? (
            <Button className="h-10 rounded-full" onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              公開服務
            </Button>
          ) : undefined
        }
      />
      {services.length === 0 ? (
        <Quiet title="還沒有公開服務">
          公開後，你分享的人可以用 <code className={code}>名稱.{machine.name}.hsulab.internal</code>{" "}
          連到它。
        </Quiet>
      ) : (
        <ul className="-mx-4 mb-8 divide-y divide-border sm:mx-0">
          {services.map((service) => {
            const address = `${serviceAddress(service.name, machine.name)}:${service.port}`;
            return (
              <li key={service.name} className="grid gap-2 px-4 py-4 sm:px-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[15px] font-medium">{service.name}</span>
                  <Chip label={service.protocol} />
                  {service.users !== undefined && role.manage && (
                    <span className="text-[13px] text-muted-foreground">
                      {service.users} 人可使用
                    </span>
                  )}
                  {role.manage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="ml-auto rounded-full text-muted-foreground hover:text-destructive"
                      aria-label={`移除 ${service.name}`}
                      onClick={() => setRemoving(service)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <code className="min-w-0 flex-1 font-mono text-[13px] [overflow-wrap:anywhere] text-foreground/80">
                    <Breakable text={address} />
                  </code>
                  <CopyButton value={address} label={`${service.name} 的位址`} />
                </div>
                {(service.routes ?? []).length > 0 && (
                  <p className="text-[13px] text-muted-foreground">
                    應用路由 {service.routes!.map((route) => route.host).join("、")}
                  </p>
                )}
                {role.manage && service.protocol === "HTTP" && (
                  <label
                    htmlFor={`public-route-${service.name}`}
                    className="flex min-h-11 cursor-pointer items-center gap-3"
                  >
                    <span className="min-w-0 flex-1 text-[13.5px]">
                      允許應用路由指向這個服務
                      <span className="block text-[12.5px] text-muted-foreground">
                        {service.publicRoute
                          ? "關閉立即生效，已接上的路由會停止；不需要簽署。"
                          : role.sign
                            ? "開啟需要簽署。"
                            : "只有擁有者或簽署者可以開啟。"}
                      </span>
                    </span>
                    <Switch
                      id={`public-route-${service.name}`}
                      checked={service.publicRoute}
                      disabled={
                        reducer.busy("unpublish_route", service.name) ||
                        (!service.publicRoute && !role.sign)
                      }
                      onCheckedChange={(value) =>
                        value
                          ? signer.sign(`允許路由指向 ${service.name}`, {
                              kind: "set-public-route",
                              name: service.name,
                              value: true,
                            })
                          : void reducer.reduce(
                              "unpublish_route",
                              `${service.name} 的應用路由已停止`,
                              service.name,
                            )
                      }
                    />
                  </label>
                )}
                {role.grantee && (
                  <MountSwitch
                    machineId={machine.id}
                    service={service}
                    onChanged={() => void refresh()}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {machine.mine && (
        <Group title="擁有者連線">
          <p className="mb-3 px-1 text-[13.5px] text-pretty text-muted-foreground">
            你自己可以連到這台機器的任何連接埠，不必先公開：
          </p>
          <Terminal
            lines={[`hsulab connect port ${machine.name} 5432`]}
            copy={`hsulab connect port ${machine.name} 5432`}
          />
        </Group>
      )}
      <PublishSheet
        open={adding}
        onOpenChange={setAdding}
        machine={machine}
        taken={services.map((service) => service.name)}
      />
      {removing && (
        <DeletionReview
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          title={`移除 ${removing.name}？`}
          removed={[
            `服務 ${removing.name}（${removing.protocol} ${removing.port}）`,
            ...(removing.routes ?? []).map((route) => `應用路由 ${route.host}，立即停止`),
            ...(removing.users ? [`${removing.users} 人無法再使用`] : []),
          ]}
          kept={[`${machine.name} 上的程式本身，與其他服務`]}
          hold={false}
          confirmLabel="移除"
          onDelete={() =>
            // Removing a service only takes access away: it applies at once, unsigned.
            reducer.reduce("remove_service", `${removing.name} 已移除`, removing.name)
          }
        />
      )}
      {signer.sheet}
    </>
  );
}

function MountSwitch({
  machineId,
  service,
  onChanged,
}: {
  machineId: string;
  service: Service;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="-mx-4 sm:-mx-0">
      <SwitchRow
        id={`mount-${service.name}`}
        title="掛載到我的電腦"
        hint="套用到你所有已登入的電腦；hsulab connect off 可以單獨關閉一台。"
        checked={service.mounted ?? true}
        disabled={busy}
        onChange={(value) => {
          setBusy(true);
          setServiceMount(machineId, service.name, value)
            .then(onChanged, (failure: unknown) =>
              toast.error(errorMessage(failure, "暫時無法變更。")),
            )
            .finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

function PublishSheet({
  open,
  onOpenChange,
  machine,
  taken,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machine: MachineProps["machine"];
  taken: string[];
}) {
  const [name, setName] = useState("");
  const [port, setPort] = useState("");
  const [protocol, setProtocol] = useState<"HTTP" | "TCP">("HTTP");
  const [publicRoute, setPublicRoute] = useState(false);
  const refresh = useConnectRefresh();
  const portNumber = Number(port);
  const nameProblem =
    name && !isDnsLabel(name)
      ? "只能用小寫英文字母、數字與 -。"
      : taken.includes(name)
        ? "已有同名的服務。"
        : "";
  const valid =
    isDnsLabel(name) &&
    !taken.includes(name) &&
    Number.isInteger(portNumber) &&
    portNumber >= 1 &&
    portNumber <= 65535;
  return (
    <SigningSheet
      open={open}
      onOpenChange={onOpenChange}
      title="公開服務"
      description={`讓你分享的人連到 ${machine.name} 上的一個連接埠。`}
      machine={machine.name}
      canContinue={valid}
      form={
        <div className="grid gap-5">
          <Field id="service-name" label="名稱">
            <Input
              id="service-name"
              value={name}
              onChange={(event) => setName(event.target.value.trim().toLowerCase())}
              placeholder="jupyter"
              autoComplete="off"
              className={settingsInput}
              aria-invalid={Boolean(nameProblem) || undefined}
            />
            <p className="text-[12.5px] text-muted-foreground">
              {nameProblem ||
                (name
                  ? serviceAddress(name, machine.name)
                  : `名稱.${machine.name}.hsulab.internal`)}
            </p>
          </Field>
          <Field id="service-port" label="連接埠">
            <Input
              id="service-port"
              inputMode="numeric"
              value={port}
              onChange={(event) => setPort(event.target.value.replace(/\D/g, "").slice(0, 5))}
              placeholder="8888"
              className={settingsInput}
            />
          </Field>
          <Field label="協定">
            <Segmented
              label="協定"
              value={protocol}
              onChange={setProtocol}
              options={[
                { value: "HTTP", label: "HTTP" },
                { value: "TCP", label: "TCP" },
              ]}
            />
          </Field>
          {protocol === "HTTP" && (
            <div className="-mx-4">
              <SwitchRow
                id="service-public-route"
                title="允許應用路由指向它"
                hint="之後可以在應用路由把公開網址接到這個服務。"
                checked={publicRoute}
                disabled={false}
                onChange={setPublicRoute}
              />
            </div>
          )}
        </div>
      }
      prepare={() =>
        policyPreparer(
          machine.id,
          {
            kind: "add-service",
            service: {
              name,
              protocol,
              port: portNumber,
              publicRoute: protocol === "HTTP" && publicRoute,
            },
          },
          namesFor(machine),
        )
      }
      submit={(envelope) => uploadPolicy(machine.id, envelope)}
      onDone={(applied) => {
        setName("");
        setPort("");
        void refresh();
        announceApplied({ machine: machine.name, applied });
      }}
    />
  );
}
