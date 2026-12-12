import { Boxes, Laptop, Route, Trash2 } from "lucide-react";
import { NumberInput } from "@ncku-hsulab/ui/number-input";
import { useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import {
  ActionRow,
  CopyRow,
  FieldRow,
  NavigationRow,
  Section,
  insetControl,
  ToggleRow,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { Button } from "@ncku-hsulab/ui/button";
import { NavAddButton } from "@ncku-hsulab/ui/nav-actions";
import { Input } from "@ncku-hsulab/ui/input";
import { errorMessage } from "@/lib/errors";
import { setServiceMount, uploadPolicy } from "../api/client";
import type { ServiceView } from "../api/types";
import { isDnsLabel, serviceAddress } from "../lib/format";
import { useConnectRefresh } from "../lib/query";
import { Terminal } from "../lib/ui";
import { announceApplied } from "../signing/review";
import { SigningSheet } from "../signing/signing-sheet";
import { policyPreparer } from "../signing/use-signing";
import { MachineHeader, namesFor, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import { ValueText } from "@ncku-hsulab/ui/value-text";

/** 服務 (proposal §2.3): which ports are reachable through Connect; each opens its own page. */
export function ServicesPage({ machine, access, nav }: MachineProps) {
  const [adding, setAdding] = useState(false);
  const services = effectivePolicy(machine).services;
  const open = (name: string) =>
    ({ name: "machine", machine: machine.name, page: "service", service: name }) as const;
  return (
    <>
      <MachineHeader
        title="服務"
        actions={
          access.can("sign") ? (
            <NavAddButton label="新增服務" onClick={() => setAdding(true)} />
          ) : undefined
        }
      />
      <Section
        caption="已設定的服務"
        info={
          access.grantee
            ? `開著「掛載到我的電腦」時，用 名稱.${machine.name}.hsulab.internal 就能連到，連線經 HsuLab Connect 加密轉送。`
            : "有存取權的人可以透過 Connect 連線。若要提供網址，請在「自架服務」設定網址與存取方式。"
        }
      >
        {services.length === 0 ? (
          <ValueRow label="尚未設定服務" disabled />
        ) : (
          services.map((service) => (
            <NavigationRow
              key={service.name}
              icon={Boxes}
              title={service.name}
              subtitle={[
                `${service.protocol} ${service.port}`,
                access.can("reduce") &&
                  service.routes.length > 0 &&
                  `${service.routes.length} 個對外網址`,
              ]
                .filter(Boolean)
                .join(" · ")}
              href={nav.href(open(service.name))}
              onNavigate={() => nav.go(open(service.name))}
            />
          ))
        )}
      </Section>
      {machine.mine && machine.policy?.ownerAnyPort && (
        <Section caption="擁有者連線" footer="將 5432 換成要連線的連接埠，不必先新增服務。">
          <Terminal
            lines={[`hsulab connect port ${machine.name} 5432`]}
            copy={`hsulab connect port ${machine.name} 5432`}
          />
        </Section>
      )}
      <PublishSheet
        open={adding}
        onOpenChange={setAdding}
        machine={machine}
        taken={services.map((service) => service.name)}
      />
    </>
  );
}

/** One service (…/services/<name>): its address, who may route to it, mount, remove. */
export function ServicePage({
  machine,
  access,
  nav,
  service: name,
}: MachineProps & { service: string }) {
  const [removing, setRemoving] = useState(false);
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const refresh = useConnectRefresh();
  const service = effectivePolicy(machine).services.find((item) => item.name === name);
  const list = { name: "machine", machine: machine.name, page: "services" } as const;
  if (!service)
    return (
      <EmptyState
        icon={<Boxes />}
        title="找不到這個服務"
        action={
          <Button variant="ghost" className="rounded-full" onClick={() => nav.replace(list)}>
            回到服務
          </Button>
        }
      />
    );
  const address = `${serviceAddress(service.name, machine.name)}:${service.port}`;
  return (
    <>
      <Section label="位址">
        <CopyRow icon={Boxes} label="位址" value={address} />
        <ValueRow label="協定" value={service.protocol} />
      </Section>
      {/* Public addresses are a manager's detail: a member sees the service, not where it is routed. */}
      {access.can("reduce") && (service.routes.length > 0 || service.protocol === "HTTP") && (
        <Section
          caption="自架服務"
          info={
            access.can("reduce") && service.protocol === "HTTP"
              ? "開啟需簽署。關閉後，已設定的對外網址會停止轉送，Connect 內部連線不受影響。"
              : undefined
          }
        >
          {access.can("reduce") && service.protocol === "HTTP" && (
            <ToggleRow
              icon={Route}
              label="允許使用對外網址"
              detail={
                !service.publicRoute && !access.can("sign")
                  ? "只有擁有者或簽署者可以開啟"
                  : service.publicRoute
                    ? service.routes.length > 0
                      ? "是否需要登入，由自架服務決定"
                      : "到「自架服務」設定網址"
                    : "目前未開放對外網址"
              }
              checked={service.publicRoute}
              busy={reducer.busy("unpublish_route", service.name)}
              disabled={!service.publicRoute && !access.can("sign")}
              onChange={(value) =>
                value
                  ? signer.sign(`允許 ${service.name} 使用對外網址`, {
                      kind: "set-public-route",
                      name: service.name,
                      value: true,
                    })
                  : void reducer.reduce(
                      "unpublish_route",
                      `停用 ${service.name} 的對外網址`,
                      service.name,
                    )
              }
            />
          )}
          {access.can("reduce") &&
            service.routes.map((route) => (
              <ValueRow
                key={route.host}
                icon={Route}
                label={
                  <ValueText truncate="middle" mono>
                    {route.host}
                  </ValueText>
                }
              />
            ))}
        </Section>
      )}
      {access.grantee && (
        <Section
          caption="我的電腦"
          info="套用到你所有已登入的電腦；hsulab connect service unmount 可以單獨關閉一台。"
        >
          <MountSwitch machineId={machine.id} service={service} onChanged={() => void refresh()} />
        </Section>
      )}
      {access.can("reduce") && (
        <Section label="移除">
          <ActionRow icon={Trash2} label="移除服務" destructive onClick={() => setRemoving(true)} />
        </Section>
      )}
      {removing && (
        <DeletionReview
          open
          onOpenChange={(open) => !open && setRemoving(false)}
          title={`移除 ${service.name}？`}
          removed={[
            `服務 ${service.name}（${service.protocol} ${service.port}）`,
            ...service.routes.map((route) => `對外網址 ${route.host}，停止轉送`),
          ]}
          kept={[`${machine.name} 上的程式本身，與其他服務`]}
          hold={false}
          confirmLabel="移除"
          onDelete={async () => {
            // Removing a service only takes access away: it is sent unsigned.
            const done = await reducer.reduce(
              "remove_service",
              `移除 ${service.name}`,
              service.name,
            );
            if (done) nav.replace(list);
            return done;
          }}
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
  service: ServiceView;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <ToggleRow
      icon={Laptop}
      label="掛載到我的電腦"
      detail={(service.mounted ?? true) ? "你的電腦可以用名稱直接連" : "不會出現在你的電腦上"}
      checked={service.mounted ?? true}
      busy={busy}
      onChange={(value) => {
        setBusy(true);
        setServiceMount(machineId, service.name, value)
          .then(onChanged, (failure: unknown) =>
            toast.error(errorMessage(failure, "暫時無法變更。")),
          )
          .finally(() => setBusy(false));
      }}
    />
  );
}

/**
 * 新增服務: a new port on the machine, signed. From a 自架服務's 連線 step (`forRoute`) it is
 * HTTP and open to routes from the start, and the caller learns its name to select it.
 */
export function PublishSheet({
  open,
  onOpenChange,
  machine,
  taken,
  forRoute = false,
  onPublished,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machine: MachineProps["machine"];
  taken: string[];
  forRoute?: boolean;
  onPublished?: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const [port, setPort] = useState("");
  const [protocol, setProtocol] = useState<"HTTP" | "TCP">("HTTP");
  const [publicRoute, setPublicRoute] = useState(forRoute);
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
      title="新增服務"
      machine={machine.name}
      link="服務"
      canContinue={valid}
      form={
        <>
          <Section
            label="服務"
            footer={
              nameProblem ||
              (name ? serviceAddress(name, machine.name) : `名稱.${machine.name}.hsulab.internal`)
            }
          >
            <FieldRow id="service-name" label="名稱">
              <Input
                id="service-name"
                value={name}
                onChange={(event) => setName(event.target.value.trim().toLowerCase())}
                placeholder="jupyter"
                autoComplete="off"
                className={insetControl}
                aria-invalid={Boolean(nameProblem) || undefined}
              />
            </FieldRow>
            <FieldRow id="service-port" label="連接埠">
              <NumberInput
                id="service-port"
                min={1}
                max={65535}
                value={port}
                onChange={setPort}
                placeholder="8888"
                className={insetControl}
              />
            </FieldRow>
            {!forRoute && (
              <FieldRow label="協定">
                <Segmented
                  label="協定"
                  value={protocol}
                  onChange={setProtocol}
                  options={[
                    { value: "HTTP", label: "HTTP" },
                    { value: "TCP", label: "TCP" },
                  ]}
                />
              </FieldRow>
            )}
          </Section>
          {protocol === "HTTP" && !forRoute && (
            <Section caption="自架服務" info="開啟後可在「自架服務」設定網址與存取方式。">
              <ToggleRow label="允許使用對外網址" checked={publicRoute} onChange={setPublicRoute} />
            </Section>
          )}
        </>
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
        onPublished?.(name);
        setName("");
        setPort("");
        void refresh();
        announceApplied({ machine: machine.name, applied });
      }}
    />
  );
}
