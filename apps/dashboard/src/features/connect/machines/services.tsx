import { Boxes, Laptop, Plus, Route, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@/components/deletion-review";
import {
  FieldRow,
  Footnote,
  GroupAction,
  InsetGroup,
  insetControl,
  Row,
  ToggleRow,
} from "@/components/inset-group";
import { EmptyState } from "@/components/page-layout";
import { Group } from "@/components/settings-page";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/features/nas/copy-button";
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

/** 服務 (proposal §2.3): which ports are reachable through Connect; each opens its own page. */
export function ServicesPage({ machine, role, nav }: MachineProps) {
  const [adding, setAdding] = useState(false);
  const services = effectivePolicy(machine).services;
  const open = (name: string) =>
    ({ name: "machine", machine: machine.name, page: "service", service: name }) as const;
  return (
    <>
      <MachineHeader title="服務" />
      <InsetGroup
        caption="服務"
        info={
          role.grantee
            ? "開著「掛載到我的電腦」時，用服務的名稱就能連到。"
            : `公開後，你分享的人可以用 名稱.${machine.name}.hsulab.internal 連到它。`
        }
        action={
          role.sign ? (
            <GroupAction icon={Plus} onClick={() => setAdding(true)}>
              公開
            </GroupAction>
          ) : undefined
        }
      >
        {services.length === 0 ? (
          <Row label="還沒有公開服務" disabled />
        ) : (
          services.map((service) => (
            <Row
              key={service.name}
              icon={Boxes}
              label={service.name}
              detail={[
                `${service.protocol} ${service.port}`,
                role.manage && `${service.users} 人可使用`,
                service.routes.length > 0 && `${service.routes.length} 條路由`,
              ]
                .filter(Boolean)
                .join(" · ")}
              href={nav.href(open(service.name))}
              onNavigate={() => nav.go(open(service.name))}
            />
          ))
        )}
      </InsetGroup>
      {machine.mine && (
        <Group title="擁有者連線">
          <Terminal
            lines={[`hsulab connect port ${machine.name} 5432`]}
            copy={`hsulab connect port ${machine.name} 5432`}
          />
          <Footnote>你自己不必先公開，就能連到任何連接埠。</Footnote>
        </Group>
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
  role,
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
      <InsetGroup label="位址">
        <Row
          icon={Boxes}
          label={<span className="font-mono text-[14px] [overflow-wrap:anywhere]">{address}</span>}
          trailing={<CopyButton value={address} label={`${service.name} 的位址`} />}
        />
        <Row label="協定" value={service.protocol} />
        {role.manage && <Row label="可使用" value={`${service.users} 人`} />}
      </InsetGroup>
      {(service.routes.length > 0 || (role.manage && service.protocol === "HTTP")) && (
        <InsetGroup
          caption="應用路由"
          info={
            role.manage && service.protocol === "HTTP"
              ? "開啟需要簽署；關閉立即生效，已接上的路由會停止。"
              : undefined
          }
        >
          {role.manage && service.protocol === "HTTP" && (
            <ToggleRow
              icon={Route}
              label="允許應用路由指向它"
              detail={!service.publicRoute && !role.sign ? "只有擁有者或簽署者可以開啟" : undefined}
              checked={service.publicRoute}
              busy={reducer.busy("unpublish_route", service.name)}
              disabled={!service.publicRoute && !role.sign}
              onChange={(value) =>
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
          )}
          {service.routes.map((route) => (
            <Row key={route.host} icon={Route} label={route.host} />
          ))}
        </InsetGroup>
      )}
      {role.grantee && (
        <InsetGroup
          caption="我的電腦"
          info="套用到你所有已登入的電腦；hsulab connect off 可以單獨關閉一台。"
        >
          <MountSwitch machineId={machine.id} service={service} onChanged={() => void refresh()} />
        </InsetGroup>
      )}
      {role.manage && (
        <InsetGroup label="移除">
          <Row icon={Trash2} label="移除服務" destructive onClick={() => setRemoving(true)} />
        </InsetGroup>
      )}
      {removing && (
        <DeletionReview
          open
          onOpenChange={(open) => !open && setRemoving(false)}
          title={`移除 ${service.name}？`}
          removed={[
            `服務 ${service.name}（${service.protocol} ${service.port}）`,
            ...service.routes.map((route) => `應用路由 ${route.host}，立即停止`),
            ...(service.users ? [`${service.users} 人無法再使用`] : []),
          ]}
          kept={[`${machine.name} 上的程式本身，與其他服務`]}
          hold={false}
          confirmLabel="移除"
          onDelete={async () => {
            // Removing a service only takes access away: it applies at once, unsigned.
            const done = await reducer.reduce(
              "remove_service",
              `${service.name} 已移除`,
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
      machine={machine.name}
      link="服務"
      canContinue={valid}
      form={
        <>
          <InsetGroup
            inset
            label="服務"
            footnote={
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
              <Input
                id="service-port"
                inputMode="numeric"
                value={port}
                onChange={(event) => setPort(event.target.value.replace(/\D/g, "").slice(0, 5))}
                placeholder="8888"
                className={insetControl}
              />
            </FieldRow>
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
          </InsetGroup>
          {protocol === "HTTP" && (
            <InsetGroup inset caption="應用路由" info="之後可以在應用路由把公開網址接到這個服務。">
              <ToggleRow
                label="允許應用路由指向它"
                checked={publicRoute}
                onChange={setPublicRoute}
              />
            </InsetGroup>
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
        setName("");
        setPort("");
        void refresh();
        announceApplied({ machine: machine.name, applied });
      }}
    />
  );
}
