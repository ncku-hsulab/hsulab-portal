import { Ban, Boxes, Globe, Plus, Share2, Trash2 } from "lucide-react";
import { useState } from "react";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import { ActionRow, GroupAction, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import { uploadPolicy } from "../api/client";
import { useNetwork } from "../network/model";
import { cliCommands, ownerNetworkGrant } from "../lib/cli-commands";
import { isDnsLabel, meshAddress } from "../lib/format";
import { useConnectRefresh } from "../lib/query";
import { Terminal } from "../lib/ui";
import { declare, isDeclared, newService, nextType, type Declared } from "../services/declare";
import { NewServiceFields } from "../services/new-service-fields";
import { ServiceConnect } from "../services/service-connect";
import { ServiceRow } from "../services/service-row";
import { serviceAddress, serviceDetail, typeOf } from "../services/types";
import { declaredService } from "../services/usable";
import { useMachineServices } from "../services/use-usable";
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
  const usable = useMachineServices(machine);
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
          usable &&
          services.map((service) => (
            <ServiceRow
              key={service.name}
              machine={usable}
              service={declaredService(service)}
              nav={nav}
              onSheet={() => undefined}
              usable={usable.services.some((item) => item.key === service.name)}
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
      <PublishSheet open={adding} onOpenChange={setAdding} machine={machine} services={services} />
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
  const usable = useMachineServices(machine);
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
  // Removing a service does not close its port for the people it was shared with.
  const open = shares.rows.filter((row) => opens(row, service));
  return (
    <>
      {usable && (
        <ServiceConnect
          machine={usable}
          service={
            usable.services.find((item) => item.key === service.name) ?? declaredService(service)
          }
        />
      )}
      {access.can("sign") && canSignMesh(machine) && service.port !== 22 && (
        <Section label="分享">
          <ActionRow
            icon={Share2}
            label="分享這個服務"
            onClick={() => sharing.open({ service: service.name })}
          />
        </Section>
      )}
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
            `服務 ${service.name}（${serviceDetail(service)}）`,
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
  services,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machine: MachineProps["machine"];
  services: readonly Declared[];
}) {
  const [entry, setEntry] = useState(() => newService(nextType(services)));
  const refresh = useConnectRefresh();
  const result = declare([entry], services)[0]!;
  const ready = isDeclared(result);
  // What an empty name becomes.
  const derived = declare([{ ...entry, name: "" }], services)[0]!;
  return (
    <SigningSheet
      open={open}
      onOpenChange={onOpenChange}
      title="新增服務"
      machine={machine.name}
      link="服務"
      canContinue={ready}
      form={
        <Section
          label="服務"
          footer={
            ready
              ? serviceAddress(typeOf(result), meshAddress(machine.name), result.port)
              : result.problem || "填入服務的連接埠。"
          }
        >
          <NewServiceFields
            value={entry}
            onChange={setEntry}
            name={isDeclared(derived) ? derived.name : ""}
          />
        </Section>
      }
      prepare={() => {
        if (!ready) throw new Error("not a service yet");
        return policyPreparer(
          machine.id,
          { kind: "add-service", service: { ...result, publicRoute: false } },
          namesFor(machine),
        );
      }}
      submit={(envelope) => uploadPolicy(machine.id, envelope)}
      onDone={(applied) => {
        setEntry(newService());
        void refresh();
        announceApplied({ machine: machine.name, applied });
      }}
    />
  );
}
