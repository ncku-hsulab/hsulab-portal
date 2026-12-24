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
import { IDLE_DAYS, rangesOf } from "../machines/access-model";
import { canSignMesh, useMesh } from "../machines/mesh-read";
import { PeopleSearch, type Pick as Found } from "../machines/people-search";
import { effectivePolicy } from "../machines/reductions";
import { sshdProblems } from "../machines/ssh-people";
import { serviceDetail } from "../services/types";
import { asksLogin, checkAccess, type Answer, type Question } from "./check";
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
  const [person, setPerson] = useState<Found | null>(null);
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
  const asked: Question["what"] | null =
    what === PORT
      ? Number.isInteger(typed) && typed >= 1 && typed <= 65535
        ? { proto, from: typed, to: typed }
        : null
      : what === SSH
        ? "ssh"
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
      {person && machine && asked && (
        <Result network={network} person={person} machine={machine} what={asked} nav={nav} />
      )}
    </>
  );
}

function Result({
  network,
  person,
  machine,
  what,
  nav,
}: Pick<Question, "network" | "machine" | "what"> & { person: Found; nav: ConnectNav }) {
  const [mesh] = useMesh(machine);
  const roles = useQuery({
    queryKey: ["admin", "roles"],
    queryFn: ({ signal }) => loadRoles(signal),
  });
  const adminRole = roles.data?.find((role) => role.key === "admin");
  const login = asksLogin(what);
  const admins = useQuery({
    queryKey: ["admin", "roles", adminRole?.id],
    queryFn: ({ signal }) => loadRole(adminRole!.id, signal),
    enabled: login && adminRole !== undefined,
  });
  // An answer that would change once the rest arrives is not one yet.
  if (
    (mesh.status === "loading" && canSignMesh(machine)) ||
    roles.isPending ||
    (login && adminRole && admins.isPending)
  )
    return <ListSkeleton variant="value" caption rows={1} />;
  const answer = checkAccess({
    network,
    machine,
    person: {
      id: person.who.id,
      username: person.username,
      root: person.who.chainRootKeyId,
    },
    what,
    mesh: mesh.status === "ready" ? mesh.value : null,
    roleNames: new Map((roles.data ?? []).map((role) => [role.id, role.name])),
    admin: admins.data ? admins.data.people.some((item) => item.id === person.who.id) : null,
  });
  const view = {
    name: "machine",
    machine: machine.name,
    page: "person",
    cid: person.who.id,
  } as const;
  const through = answer.can === false ? [] : answer.through;
  return (
    <Section caption="結果">
      <Row
        icon={answer.can === "unknown" ? CircleHelp : answer.can ? CircleCheck : CircleMinus}
        label={answer.can === "unknown" ? "無法確認" : answer.can ? "可以" : "不行"}
        detail={reason(answer, person.name, machine)}
        detailLines={2}
      />
      {through.map((item) => {
        const row = {
          detail: item.from.length ? `從 ${item.from.join("、")}` : undefined,
          value: item.idle
            ? "可能已停止"
            : item.end === undefined
              ? "期限不明"
              : item.end === null
                ? "不限期"
                : left(item.end),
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

/** Why, and what to do about it, in one line; for a yes only that the machine is off. */
export function reason(
  answer: Answer,
  name: string,
  machine: Pick<MachineDetail, "name" | "kind" | "online" | "sshd" | "os">,
): string | undefined {
  const reader = machine.kind === "LAB" ? "能簽署的管理員" : "擁有者";
  if (answer.can === true)
    return machine.online ? undefined : `${machine.name} 離線，上線後可以使用。`;
  switch (answer.why) {
    case "closed":
      return `${machine.name} 還沒開啟連線或登入。`;
    case "computer":
      return `${name}沒有已加入 Connect 的電腦。`;
    case "share":
      return `沒有開放給${name}的分享。`;
    case "login":
      return `${name}沒有可以登入的帳號。`;
    case "identity":
      return `${name}重新開啟過簽署，需要重新分享。`;
    case "account":
      return "機器上沒有這個帳號，請先建立或改用其他帳號。";
    case "sshd": {
      const [problem] = sshdProblems(machine);
      return problem && `${problem.title}。${problem.fix}`;
    }
    case "idle":
      return `連線 ${IDLE_DAYS} 天沒用就會停止，這筆已超過 ${IDLE_DAYS} 天。到「分享」重新啟用。`;
    case "rules":
      return `有開放的分享，但 ${IDLE_DAYS} 天沒用就會停止。請${reader}到「分享」查看。`;
    case "accounts":
      return `有登入帳號，但能不能連線要由${reader}到「SSH 與終端機」查看。`;
    case "admin":
      return `讀不到管理員名單，無法確認${name}是不是管理員。請重新整理。`;
    case "chain":
      return answer.can === false
        ? `${name}還沒開啟簽署。`
        : `這筆分享沒有寫明${name}的簽署身分。重新分享後就能登入。`;
  }
}
