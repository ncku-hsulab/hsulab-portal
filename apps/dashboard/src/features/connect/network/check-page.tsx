import { CircleCheck, CircleHelp, CircleMinus } from "lucide-react";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { InsetSelect } from "@ncku-hsulab/ui/choice-rows";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import {
  FieldRow,
  NavigationRow,
  ProfileRow,
  Row,
  RowButton,
  Section,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { NumberInput } from "@ncku-hsulab/ui/number-input";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { loadRole, loadRoles } from "@/features/operations/roles/client";
import { getMachine } from "../api/client";
import type { MachineDetail } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { left } from "../lib/format";
import { useConnect } from "../lib/query";
import { rangesOf } from "../machines/access-model";
import { useMesh } from "../machines/mesh-read";
import { PeopleSearch, type Pick } from "../machines/people-search";
import { effectivePolicy } from "../machines/reductions";
import { serviceDetail } from "../services/types";
import { checkLogin, checkPort, type Answer } from "./check";
import { MachinePicker } from "./machine-picker";
import { useNetwork, type NetworkSnapshot } from "./model";

const SSH = "*ssh";
const PORT = "*port";

/** 檢查存取: one person, one machine, one service; whether it works, through what and until when. */
export function CheckPage({ nav }: { nav: ConnectNav }) {
  const [network, retry] = useNetwork();
  return (
    <PageState
      status={network.status}
      message={network.status === "error" ? network.message : undefined}
      onRetry={retry}
      skeleton={<ListSkeleton variant="value" rows={3} />}
    >
      {network.status === "ready" && <Check network={network.value} nav={nav} />}
    </PageState>
  );
}

function Check({ network, nav }: { network: NetworkSnapshot; nav: ConnectNav }) {
  const [person, setPerson] = useState<Pick | null>(null);
  const [machineId, setMachineId] = useState("");
  const [chosen, setChosen] = useState("");
  const [port, setPort] = useState("");
  const [proto, setProto] = useState<"TCP" | "UDP">("TCP");
  const node = network.nodes.find((item) => item.id === machineId);
  const [detail, retry] = useConnect(
    ["machine", machineId],
    (signal) => getMachine(machineId, signal),
    {
      enabled: Boolean(node),
    },
  );
  const machine = detail.status === "ready" ? detail.value : null;
  const services = machine
    ? effectivePolicy(machine).services.filter((service) => service.port !== 22)
    : [];
  const service = services.find((item) => item.name === chosen);
  // Without a choice, the first thing the machine offers.
  const what = service || chosen === SSH || chosen === PORT ? chosen : (services[0]?.name ?? SSH);
  const typed = Number(port);
  const range =
    what === PORT
      ? Number.isInteger(typed) && typed >= 1 && typed <= 65535
        ? { proto, from: typed, to: typed }
        : null
      : what === SSH
        ? null
        : rangesOf(service ?? services[0]!);
  return (
    <>
      <Section caption="成員">
        {person ? (
          <ProfileRow
            avatar={<InitialAvatar name={person.name} className="size-8 text-[13px]" />}
            name={person.name}
            subtitle={`@${person.username}`}
            trailing={<RowButton onClick={() => setPerson(null)}>更換</RowButton>}
          />
        ) : (
          <PeopleSearch anyone onPick={setPerson} />
        )}
      </Section>
      <Section caption="要使用">
        <FieldRow label="機器">
          <MachinePicker
            selected={node}
            nodes={network.nodes}
            onPick={(id) => {
              setMachineId(id);
              setChosen("");
            }}
          />
        </FieldRow>
        {detail.status === "error" && node && (
          <ValueRow
            label={detail.message}
            trailing={<RowButton onClick={retry}>再試一次</RowButton>}
          />
        )}
        {machine && (
          <FieldRow id="check-service" label="服務">
            <InsetSelect
              id="check-service"
              value={what}
              onChange={(event) => setChosen(event.target.value)}
            >
              {services.map((item) => (
                <option key={item.name} value={item.name}>
                  {`${item.name}（${serviceDetail(item)}）`}
                </option>
              ))}
              <option value={SSH}>SSH</option>
              <option value={PORT}>其他連接埠</option>
            </InsetSelect>
          </FieldRow>
        )}
        {machine && what === PORT && (
          <>
            <FieldRow label="協定">
              <Segmented
                label="協定"
                value={proto}
                onChange={setProto}
                options={[
                  { value: "TCP", label: "TCP" },
                  { value: "UDP", label: "UDP" },
                ]}
              />
            </FieldRow>
            <FieldRow id="check-port" label="連接埠">
              <NumberInput
                id="check-port"
                min={1}
                max={65535}
                value={port}
                onChange={setPort}
                placeholder="8080"
                className={insetControl}
              />
            </FieldRow>
          </>
        )}
      </Section>
      {person && machine && node && (range || what === SSH) && (
        <Result network={network} person={person} machine={machine} range={range} nav={nav} />
      )}
    </>
  );
}

function Result({
  network,
  person,
  machine,
  range,
  nav,
}: {
  network: NetworkSnapshot;
  person: Pick;
  machine: MachineDetail;
  /** Null asks for the login. */
  range: ReturnType<typeof rangesOf> | null;
  nav: ConnectNav;
}) {
  const [mesh] = useMesh(machine);
  const state = mesh.status === "ready" ? mesh.value : null;
  const roles = useQuery({
    queryKey: ["admin", "roles"],
    queryFn: ({ signal }) => loadRoles(signal),
  });
  const adminRole = roles.data?.find((role) => role.key === "admin");
  const forAdmins = effectivePolicy(machine).adminsAccounts.length > 0;
  const admins = useQuery({
    queryKey: ["admin", "roles", adminRole?.id],
    queryFn: ({ signal }) => loadRole(adminRole!.id, signal),
    enabled: !range && forAdmins && adminRole !== undefined,
  });
  const who = { id: person.who.id, username: person.username };
  // An answer that would change once the rules arrive is not one yet.
  if (mesh.status === "loading" && machine.capabilities.includes("sign"))
    return <ListSkeleton variant="value" caption rows={1} />;
  const answer = range
    ? checkPort({
        network,
        person: who,
        machineId: machine.id,
        range,
        rules: state && state.joined && !state.renewed ? state.grants : null,
        roleNames: new Map((roles.data ?? []).map((role) => [role.id, role.name])),
      })
    : checkLogin({
        machine,
        mesh: state,
        person: who,
        admin: admins.data ? admins.data.people.some((item) => item.id === who.id) : null,
      });
  const view = {
    name: "machine",
    machine: machine.name,
    page: "person",
    cid: person.who.id,
  } as const;
  const through = answer?.can ? answer.through : [];
  return (
    <Section
      caption="結果"
      footer={
        through.some((item) => item.end === undefined)
          ? `期限由機器的${machine.kind === "LAB" ? "管理員" : "擁有者"}查看。`
          : undefined
      }
    >
      <Row
        icon={!answer ? CircleHelp : answer.can ? CircleCheck : CircleMinus}
        label={!answer ? "無法確認" : answer.can ? "可以" : "不行"}
        detail={reason(answer, person.name, machine)}
        detailLines={2}
      />
      {through.map((item) => {
        const row = {
          detail: item.from.length ? `從 ${item.from.join("、")}` : undefined,
          value:
            item.end === undefined ? "期限不明" : item.end === null ? "不限期" : left(item.end),
        };
        return item.source === "直接分享" ? (
          <NavigationRow
            key={item.source}
            title={item.source}
            subtitle={row.detail}
            value={row.value}
            href={nav.href(view)}
            onNavigate={() => nav.go(view)}
          />
        ) : (
          <ValueRow key={item.source} label={item.source} {...row} />
        );
      })}
    </Section>
  );
}

/** Why, in one line; for a yes only that the machine is off. */
function reason(answer: Answer, name: string, machine: MachineDetail): string | undefined {
  if (!answer) return "只有這台機器的簽署者能查看登入帳號。";
  if (answer.can) return machine.online ? undefined : `${machine.name} 離線，上線後可以使用。`;
  switch (answer.why) {
    case "closed":
      return `${machine.name} 還沒開啟連線或登入。`;
    case "computer":
      return `${name}沒有已加入 Connect 的電腦。`;
    case "share":
      return `沒有開放給${name}的分享。`;
    case "login":
      return `${name}沒有可登入終端機的帳號。`;
  }
}
