import { useState } from "react";
import { ChevronRight, Laptop } from "lucide-react";
import { Button } from "@ncku-hsulab/ui/button";
import { ActionRow, NavigationRow, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { EmptyState, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useListQuery } from "@/hooks/use-list-query";
import type { ConnectNav, Viewer } from "../connect-page";
import { grantWords } from "../lib/format";
import { machineIcon } from "../lib/ui";
import { filterMachines, machineQueryDefaults } from "../machines/filter";
import { myGrants, ShareEnd } from "../machines/my-access";
import { ownComputers } from "../machines/shared-access";
import { newDraft, requestable } from "../requests/draft";
import { useRequestSheet } from "../requests/request-sheet";
import { useMachineSheet } from "./machine-sheet";
import { ServiceRow } from "./service-row";
import { serviceTypes } from "./types";
import {
  filterUsable,
  serviceQueryDefaults,
  withPresence,
  type ServiceQuery,
  type UsableMachine,
} from "./usable";
import { useUsable, type Usable } from "./use-usable";

const states = [
  { value: "all", label: "全部" },
  { value: "online", label: "線上" },
  { value: "offline", label: "離線" },
];
const kinds = [
  { value: "all", label: "所有機器" },
  { value: "PERSONAL", label: "個人" },
  { value: "LAB", label: "實驗室" },
];
const scopes = [
  { value: "all", label: "全部" },
  { value: "mine", label: "我的機器" },
  { value: "shared", label: "分享給我" },
];
const sorts = [
  { value: "name", label: "名稱" },
  { value: "state", label: "線上優先" },
  { value: "seen", label: "最近上線" },
];
const types = [
  { value: "all", label: "所有類型" },
  ...serviceTypes.map(({ key, label }) => ({ value: key, label })),
];

/** Unknown values in a shared URL fall back to the defaults instead of hiding everything. */
function normalize(query: ServiceQuery): ServiceQuery {
  const pick = (options: { value: string }[], value: string) =>
    options.some((option) => option.value === value) ? value : options[0]!.value;
  return {
    q: query.q,
    scope: pick(scopes, query.scope),
    type: pick(types, query.type),
    state: pick(states, query.state),
    kind: pick(kinds, query.kind),
    sort: pick(sorts, query.sort),
  } as ServiceQuery;
}

/** Lab machines to ask for that show at once; the rest unfold. */
const LAB_SHOWN = 5;

/** 服務: every service I can use, by machine, and the lab machines I may ask for. */
export function ServicesListPage({ viewer, nav }: { viewer: Viewer; nav: ConnectNav }) {
  const { status, message, value, retry } = useUsable();
  const count = useRememberedCount(
    "connect/services",
    value?.usable.reduce((sum, machine) => sum + machine.services.length, 0),
    4,
  );
  return (
    <PageState
      status={status}
      message={message}
      onRetry={retry}
      skeleton={<ListSkeleton variant="navigation" caption rows={count} />}
    >
      {value && <Services {...value} viewer={viewer} nav={nav} />}
    </PageState>
  );
}

function Services({
  machines,
  network,
  usable,
  viewer,
  nav,
}: Usable & { viewer: Viewer; nav: ConnectNav }) {
  const [raw, setQuery] = useListQuery(serviceQueryDefaults);
  const [allLab, setAllLab] = useState(false);
  const query = normalize(raw);
  const request = useRequestSheet((sent) => nav.go({ name: "request", id: sent.id }));
  const ask = (id: string) => {
    const target = requestable(machines, id);
    return target ? () => request.ask(target, newDraft(target.permissions)) : null;
  };
  const sheet = useMachineSheet({ usable, network, nav, onAsk: ask });
  const shown = filterUsable(usable, query);
  const withServices = shown.filter((machine) => machine.services.length > 0);
  // Shared, but nothing to connect to: its status, or the right to manage it.
  const idle = shown.filter((machine) => !machine.services.length && !machine.mine);
  const known = new Set(usable.map((machine) => machine.id));
  const lab =
    query.type === "all" && query.scope === "all"
      ? filterMachines(
          withPresence(machines, network).filter(
            (m) => !m.mine && m.kind === "LAB" && !known.has(m.id),
          ),
          { ...machineQueryDefaults, q: query.q, state: query.state, kind: query.kind },
        )
      : [];
  const narrowed =
    query.q.trim() !== "" ||
    (["scope", "type", "state", "kind"] as const).some((key) => query[key] !== "all");
  return (
    <>
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: "搜尋服務、機器或連接埠",
        }}
        scopes={{
          label: "服務來源",
          value: query.scope,
          options: scopes,
          onChange: (scope) => setQuery({ scope: scope as ServiceQuery["scope"] }),
        }}
        filters={[
          {
            label: "類型",
            value: query.type,
            onChange: (type) => setQuery({ type: type as ServiceQuery["type"] }),
            options: types,
          },
          {
            label: "狀態",
            value: query.state,
            onChange: (state) => setQuery({ state: state as ServiceQuery["state"] }),
            options: states,
          },
          {
            label: "機器",
            value: query.kind,
            onChange: (kind) => setQuery({ kind: kind as ServiceQuery["kind"] }),
            options: kinds,
          },
        ]}
        sort={{
          value: query.sort,
          onChange: (sort) => setQuery({ sort: sort as ServiceQuery["sort"] }),
          options: sorts,
        }}
      />
      {!ownComputers(machines).length && (
        <Section label="你的電腦">
          <ActionRow
            icon={Laptop}
            label="加入這台電腦"
            detail="檔案和連接埠從已加入的電腦連線"
            onClick={() => nav.go({ name: "add" })}
          />
        </Section>
      )}
      {!withServices.length &&
        (narrowed && !idle.length && !lab.length ? (
          <EmptyState
            title={query.q.trim() ? `找不到「${query.q.trim()}」` : "沒有符合的服務"}
            action={
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ ...serviceQueryDefaults, sort: query.sort })}
              >
                清除篩選
              </Button>
            }
          />
        ) : (
          !narrowed && <EmptyState title="還沒有可以使用的服務" />
        ))}
      {withServices.map((machine) => (
        <Section
          key={machine.id}
          caption={
            <MachineCaption
              machine={machine}
              onOpen={() => (machine.canOpen ? nav.go(pageOf(machine)) : sheet.open(machine.id))}
            />
          }
          label={machine.name}
        >
          {machine.services.map((service) => (
            <ServiceRow
              key={service.key}
              machine={machine}
              service={service}
              nav={nav}
              onSheet={() => sheet.open(machine.id, service.key)}
            />
          ))}
          {!machine.mine &&
            machine.detail &&
            myGrants(machine.detail, viewer)
              .filter((grant) => grant.expiresAt)
              .map((grant, _, ending) => (
                <ShareEnd
                  key={grant.id}
                  machine={machine}
                  grant={grant}
                  label={ending.length > 1 ? `期限 · ${grantWords(grant)}` : "期限"}
                  ask={request.ask}
                />
              ))}
        </Section>
      ))}
      {idle.length > 0 && (
        <Section caption="沒有服務的機器">
          {idle.map((machine) => (
            <NavigationRow
              key={machine.id}
              icon={machineIcon(machine.os)}
              title={machine.name}
              subtitle={[machine.owner, idleWords(machine)].filter(Boolean).join(" · ")}
              value={machine.online ? undefined : "離線"}
              tone="muted"
              {...(machine.canOpen
                ? {
                    href: nav.href(pageOf(machine)),
                    onNavigate: () => nav.go(pageOf(machine)),
                  }
                : { onClick: () => sheet.open(machine.id) })}
            />
          ))}
        </Section>
      )}
      {lab.length > 0 && (
        <Section caption="其他實驗室機器">
          {(allLab ? lab : lab.slice(0, LAB_SHOWN)).map((machine) => (
            <ValueRow
              key={machine.id}
              icon={machineIcon(machine.os)}
              label={machine.name}
              trailing={
                <RowButton label={`請求使用 ${machine.name}`} onClick={() => request.ask(machine)}>
                  請求存取
                </RowButton>
              }
            />
          ))}
          {lab.length > LAB_SHOWN && (
            <ActionRow
              label={allLab ? "收合清單" : `顯示其他 ${lab.length - LAB_SHOWN} 台`}
              onClick={() => setAllLab(!allLab)}
            />
          )}
        </Section>
      )}
      {sheet.sheet}
      {request.sheet}
    </>
  );
}

const pageOf = (machine: Pick<UsableMachine, "name">) =>
  ({ name: "machine", machine: machine.name, page: "overview" }) as const;

/** 「nas › · 實驗室 · 離線」: the name opens the machine. */
function MachineCaption({ machine, onOpen }: { machine: UsableMachine; onOpen: () => void }) {
  const about = [
    machine.owner,
    !machine.mine && machine.machine?.canSign && "你是簽署者",
    !machine.online && "離線",
  ].filter(Boolean);
  return (
    <>
      <button
        type="button"
        aria-label={`查看 ${machine.name}`}
        onClick={onOpen}
        className="relative inline-flex max-w-full items-center rounded-md text-foreground after:absolute after:-inset-x-2 after:-inset-y-3 focus-inset hover:underline"
      >
        <span className="min-w-0 truncate">{machine.name}</span>
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </button>{" "}
      {about.join(" · ")}
    </>
  );
}

/** What someone has on a machine that opens no service to them. */
export function idleWords({ machine }: Pick<UsableMachine, "machine">): string {
  if (machine?.canSign) return "可管理";
  const held = machine?.permissions ?? [];
  if (held.includes("FORWARD")) return "還沒有開放的服務";
  return held.includes("SSH") ? "還不能登入" : "可查看狀態";
}
