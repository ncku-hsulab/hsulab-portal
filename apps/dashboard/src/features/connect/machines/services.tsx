import { Ban, Boxes, Globe, Plus, Share2, Trash2 } from "lucide-react";
import { NumberInput } from "@ncku-hsulab/ui/number-input";
import { useState } from "react";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import {
  ActionRow,
  CopyRow,
  FieldRow,
  GroupAction,
  NavigationRow,
  Section,
  insetControl,
  ToggleRow,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { Button } from "@ncku-hsulab/ui/button";
import { Input } from "@ncku-hsulab/ui/input";
import { uploadPolicy } from "../api/client";
import { useNetwork } from "../network/model";
import { cliCommands, ownerNetworkGrant } from "../lib/cli-commands";
import { isDnsLabel, meshAddress } from "../lib/format";
import { useConnectRefresh } from "../lib/query";
import { Terminal } from "../lib/ui";
import { announceApplied } from "../signing/review";
import { SigningSheet } from "../signing/signing-sheet";
import { policyPreparer } from "../signing/use-signing";
import { opens, whoName } from "./access-model";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { namesFor } from "./names";
import { effectivePolicy, useReductions } from "./reductions";
import { canSignMesh, useMesh } from "./mesh-read";
import { gatewayOfMesh, gatewayOfNetwork, isUrlPort } from "./url-access";
import { canAttach, NewUrlRow, useMachineUrls } from "./urls";
import { useAccessRows, useSharing } from "./use-sharing";
import { useAllowUrl } from "./use-url-access";

/**
 * 對外網址: the machine's URLs, each opening its app, and one way to add one. Below them the
 * declared services (TCP ones too), each with its own page. A member, who does not manage the
 * machine, sees the services alone.
 */
export function ServicesPage({ machine, access, nav, viewer }: MachineProps) {
  const [adding, setAdding] = useState(false);
  const services = effectivePolicy(machine).services;
  const [network] = useNetwork();
  const manages = access.can("reduce");
  const dial = cliCommands.dial.replace("<machine>", machine.name);
  const wildcard =
    machine.mine &&
    machine.online &&
    isDnsLabel(machine.name) &&
    network.status === "ready" &&
    ownerNetworkGrant(network.value, machine.id)?.ports === "all";
  const open = (name: string) =>
    ({ name: "machine", machine: machine.name, page: "service", service: name }) as const;
  return (
    <>
      <MachineHeader title={manages ? "對外網址" : "服務"} />
      {manages && <UrlSection machine={machine} viewer={viewer} nav={nav} />}
      <Section
        caption="服務"
        info={`已加入 Connect 的電腦用機器名稱和連接埠連線。${manages ? "新增後，到「分享」開放給其他人。" : ""}`}
        action={
          access.can("sign") ? (
            <GroupAction icon={Plus} onClick={() => setAdding(true)}>
              新增
            </GroupAction>
          ) : undefined
        }
      >
        {services.length === 0 ? (
          <ValueRow label="還沒有服務" disabled />
        ) : (
          services.map((service) => (
            <NavigationRow
              key={service.name}
              icon={Boxes}
              title={service.name}
              subtitle={`${service.protocol} ${service.port}`}
              href={nav.href(open(service.name))}
              onNavigate={() => nav.go(open(service.name))}
            />
          ))
        )}
      </Section>
      {wildcard && (
        <Section
          caption="從我的其他機器連線"
          footer="在已加入 Connect 的電腦執行，把 5432 換成服務的 TCP 連接埠。"
        >
          <Terminal lines={[dial]} copy={dial} />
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

function UrlSection({ machine, viewer, nav }: Pick<MachineProps, "machine" | "viewer" | "nav">) {
  const { urls, row } = useMachineUrls(machine, viewer, nav);
  return (
    <Section label="對外網址">
      {urls.length === 0 && <ValueRow label="還沒有網址" disabled />}
      {urls.map(row)}
      {canAttach(machine, viewer) && (
        <NewUrlRow machine={machine} viewer={viewer} nav={nav} label="開放成網址" />
      )}
    </Section>
  );
}

/** One service (…/services/<name>): its address, its URLs, remove. */
export function ServicePage({
  machine,
  access,
  nav,
  viewer,
  service: name,
}: MachineProps & { service: string }) {
  const [removing, setRemoving] = useState(false);
  const shares = useAccessRows(machine);
  const sharing = useSharing(machine, shares);
  const reducer = useReductions(machine);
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
  const address = `${meshAddress(machine.name)}:${service.port}`;
  // Removing a service does not close its port for the people it was shared with.
  const open = shares.rows.filter((row) => opens(row, service));
  return (
    <>
      <Section label="位址">
        <CopyRow icon={Boxes} label="內部位址" value={address} />
        <ValueRow label="協定" value={service.protocol} />
        {access.can("sign") && canSignMesh(machine) && service.port !== 22 && (
          <ActionRow
            icon={Share2}
            label="分享這個連接埠"
            onClick={() => sharing.open({ service: service.name })}
          />
        )}
      </Section>
      {/* Public addresses are a manager's detail: a member sees the service, not where it is routed. */}
      {access.can("reduce") && (service.routes.length > 0 || service.protocol === "HTTP") && (
        <ServiceUrls
          machine={machine}
          viewer={viewer}
          nav={nav}
          service={service}
          reducer={reducer}
        />
      )}
      {access.can("reduce") && (
        <Section label="移除">
          <ActionRow icon={Trash2} label="移除服務" destructive onClick={() => setRemoving(true)} />
        </Section>
      )}
      {sharing.element}
      {removing && (
        <DeletionReview
          open
          onOpenChange={(open) => !open && setRemoving(false)}
          title={`移除 ${service.name}？`}
          removed={[
            `服務 ${service.name}（${service.protocol} ${service.port}）`,
            ...service.routes.map((route) => `對外網址 ${route.host}，停止轉送`),
          ]}
          kept={[
            `${machine.name} 上的程式本身，與其他服務`,
            ...(open.length
              ? [`分享給 ${open.map(whoName).join("、")} 的連接埠，到「分享」停止`]
              : []),
          ]}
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
    </>
  );
}

/**
 * A service's URLs, and whether it may have one: on only when both signed documents allow it. A
 * signer's answer comes from the Mesh policy itself; others know it only for a URL already in use.
 */
function ServiceUrls({
  machine,
  viewer,
  nav,
  service,
  reducer,
}: Pick<MachineProps, "machine" | "viewer" | "nav"> & {
  service: MachineProps["machine"]["services"][number];
  reducer: ReturnType<typeof useReductions>;
}) {
  const { urls, row, facts } = useMachineUrls(machine, viewer, nav);
  const allowing = useAllowUrl();
  const signs = canSignMesh(machine);
  const [mesh] = useMesh(machine, service.publicRoute);
  const gateway =
    signs && mesh.status === "ready" && mesh.value
      ? gatewayOfMesh(mesh.value)
      : facts && gatewayOfNetwork(facts.network, machine.id, service.routes.length > 0);
  // Unknown (nothing uses it yet, and only a signer could tell) goes by the machine policy alone.
  const half = service.publicRoute && gateway !== null && !gateway.ports.has(service.port);
  const checking = service.publicRoute && signs && mesh.status === "loading";
  const own = urls.filter((url) => url.service === service.name);
  const target = { machineId: machine.id, service: service.name };
  const stop = () =>
    void reducer.reduce("unpublish_route", `停用 ${service.name} 的對外網址`, service.name);
  return (
    <Section
      caption="對外網址"
      info="開啟後，這個連接埠可以透過網址連線；誰能開啟網址由應用的「存取」決定。關閉會停止所有網址。"
    >
      {service.protocol === "HTTP" && isUrlPort(service.port) && (
        <ToggleRow
          icon={Globe}
          label="允許使用對外網址"
          detail={
            checking
              ? undefined
              : half
                ? signs
                  ? "還差一步，開啟後完成"
                  : `還差一步，要由${machine.kind === "LAB" ? "管理員" : "擁有者"}開啟`
                : !service.publicRoute && !signs
                  ? `要由${machine.kind === "LAB" ? "管理員" : "擁有者"}開啟`
                  : undefined
          }
          checked={service.publicRoute && !half && !checking}
          busy={checking || allowing.busy || reducer.busy("unpublish_route", service.name)}
          disabled={!signs && (half || !service.publicRoute)}
          onChange={(value) => (value ? void allowing.start(target) : stop())}
        />
      )}
      {own.map(row)}
      {/* Half allowed, a URL may still get through directly: the way to stop that stays. */}
      {half && !checking && own.length > 0 && (
        <ActionRow
          icon={Ban}
          label="停止對外網址"
          destructive
          busy={reducer.busy("unpublish_route", service.name)}
          onClick={stop}
        />
      )}
      {own.length === 0 &&
        service.protocol === "HTTP" &&
        isUrlPort(service.port) &&
        canAttach(machine, viewer) &&
        (signs || service.publicRoute) && (
          <NewUrlRow
            machine={machine}
            viewer={viewer}
            nav={nav}
            service={service.name}
            label="建立網址"
          />
        )}
      {allowing.sheet}
    </Section>
  );
}

/** 新增服務: declares a port on the machine, signed. A URL for it is 開放成網址, never this. */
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
  const refresh = useConnectRefresh();
  const portNumber = Number(port);
  const nameProblem =
    name && !isDnsLabel(name)
      ? "只能用小寫英文字母、數字與 -。"
      : taken.includes(name)
        ? "已有同名的服務。"
        : "";
  const validPort = Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535;
  const valid = isDnsLabel(name) && !taken.includes(name) && validPort;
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
              (validPort
                ? `${meshAddress(machine.name)}:${portNumber}`
                : "連接埠須介於 1 到 65535。")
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
          </Section>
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
              publicRoute: false,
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
