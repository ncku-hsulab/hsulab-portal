import { lazy, Suspense, useState } from "react";
import { NumberInput } from "@ncku-hsulab/ui/number-input";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { DEFAULT_CATEGORY, sortCategories } from "@/lib/application-category";
import {
  Cable,
  Globe,
  Laptop,
  Network,
  Route as RouteIcon,
  Server,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import {
  checkCustomHost,
  customHostDnsText,
  parentOf,
  routeErrors,
  type CustomHostCheck,
  type RouteSuffixes,
  type RouteZone,
} from "../client";
import { routeErrorMessage } from "./shared";
import { CategoryField } from "@/components/category-field";
import {
  ActionRow,
  CopyRow,
  FieldRow,
  Footnote,
  insetControl,
  Section,
  ToggleRow,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { DelayedFallback } from "@ncku-hsulab/ui/loading";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { AppRouteInput, RouteAccess, UpstreamNetwork } from "../client";
import type { RouteSection } from "../lib/sub-path";
import type { MachineScope } from "./machine-picker";
import { CheckRows, ChoiceRows, InsetSelect } from "@ncku-hsulab/ui/choice-rows";
import { accessOptions, type Role } from "./shared";
import { connections, help, paths } from "@/features/app-kinds/copy";
import { DocLink } from "@/features/docs/doc-link";

export type { MachineScope } from "./machine-picker";
import type { Viewer } from "@/features/connect/connect-page";

// HsuLab Connect's client loads only when a route goes to a machine.
const MachinePicker = lazy(() =>
  import("./machine-picker").then((module) => ({ default: module.MachinePicker })),
);

/** The form state: the API input, with the allowlist as typed (one entry per line). */
/**
 * A route being edited. `access` is the single value the new-route flow offers (免登入, any
 * account, roles); the server maps it onto the route's policy. Existing routes change their
 * policy on the 存取 pages instead.
 */
export type Draft = Omit<AppRouteInput, "sourceAllowlist" | "access" | "accessPolicy"> & {
  allowlistText: string;
  /** A MEMBER route's username (shown, never sent: the server keeps it). */
  namespace?: string;
  /** A port typed for `machine.service`, whose service the last step may still have to add (never sent). */
  machinePort?: number | undefined;
  access: RouteAccess;
};

export const toInput = (draft: Draft): AppRouteInput => {
  const { allowlistText, namespace: _namespace, machinePort: _port, ...rest } = draft;
  return {
    ...rest,
    sourceAllowlist: allowlistText
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  };
};

type Props = {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  suffixes: RouteSuffixes;
  /** Custom domains under these only administrators set (`labDomainsAllowed`). */
  labDomains?: string[];
  labDomainsAllowed?: boolean;
  /** The route being edited (its own custom domain is not "taken" when checked). */
  routeId?: string;
  /** The custom domain's last DNS check (from 重新檢查 or a refused save); null before one. */
  hostCheck?: CustomHostCheck | null;
  onHostCheck?: (check: CustomHostCheck | null) => void;
  roles: Role[];
  networks: UpstreamNetwork[];
  allowAnyUpstream: boolean;
  wanConfigured?: boolean;
  wanAddress?: string | null;
  /** The shared category list (see getAppCategories). */
  categories?: string[];
  /** Whose machines a machine service may come from; `mine` when not given. */
  machineScope?: MachineScope;

  /** The create flow's person: a machine is added without leaving it. */
  viewer?: Viewer;
  /** 連線方式 as already picked in 新增應用: it is not asked again. */
  via?: "address" | "machine" | null;
  /** Whether 加入機器 holds a typed code. */
  onTyping?: (typing: boolean) => void;
};

const mono = "font-mono";
/** A multi-line text inside a stacked FieldRow: no frame, the row is the field. */
const insetText =
  "block min-h-28 w-full resize-none border-0 bg-transparent p-0 pb-2 text-[15px] outline-none placeholder:text-muted-foreground/70";

/** Name and address: the first step of a new route. */
export function GeneralFields(props: Props) {
  const { draft, set } = props;
  return (
    <>
      <ZoneRows {...props} />
      <Section label="名稱與網址" footer="名稱也顯示在應用目錄。">
        <FieldRow id="route-name" label="名稱">
          <input
            id="route-name"
            value={draft.name}
            onChange={(event) => set({ name: event.target.value })}
            required
            maxLength={120}
            placeholder="Jupyter"
            className={insetControl}
          />
        </FieldRow>
        <HostRow {...props} />
      </Section>
    </>
  );
}

/**
 * 歸屬 (administrators only): a person's own service under their username, an official lab
 * app, or infrastructure (always public entrance, always signed in).
 */
export function ZoneRows({ draft, set, suffixes }: Props) {
  if (!suffixes.zonesAllowed) return null;
  const zone: RouteZone = draft.zone ?? "MEMBER";
  const label = draft.hostnameLabel || "名稱";
  const at = (next: RouteZone) =>
    `${label}.${parentOf(suffixes, { ...draft, zone: next, namespace: draft.namespace })}`;
  return (
    <Section
      caption="歸屬"
      info="個人服務放在負責人的帳號底下；實驗室應用與基礎建設只有管理員能設定。基礎建設一律經公開入口並需登入。"
    >
      <ChoiceRows
        name="route-zone"
        value={zone}
        onChange={(value) => {
          const next = value as RouteZone;
          set({
            zone: next,
            ...(next === "INFRA"
              ? { ingress: "WAN" as const, ...(draft.access === "PUBLIC" ? { access: "SSO" } : {}) }
              : {}),
          });
        }}
        options={[
          { value: "MEMBER", label: "個人服務", hint: at("MEMBER") },
          { value: "LAB", label: "實驗室應用", hint: at("LAB") },
          ...(suffixes.infra || zone === "INFRA"
            ? [{ value: "INFRA", label: "基礎建設", hint: at("INFRA") }]
            : []),
        ]}
      />
    </Section>
  );
}

function HostRow({ draft, set, suffixes }: Props) {
  // The address follows the zone and the entrance: `<label>.<parent>`.
  const suffix = parentOf(suffixes, draft);
  return (
    <FieldRow id="route-host" label="網址" stacked>
      <div data-tour="route-host" className="flex min-h-9 items-center gap-0.5 font-mono">
        <input
          id="route-host"
          value={draft.hostnameLabel}
          onChange={(event) =>
            set({ hostnameLabel: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })
          }
          required
          maxLength={63}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="notebook"
          className={cn(
            insetControl,
            "h-9 w-auto max-w-[70%] min-w-[5ch] flex-none field-sizing-content",
          )}
        />
        <span className="min-w-0 truncate text-[15px] text-muted-foreground">.{suffix}</span>
      </div>
      {(draft.zone ?? "MEMBER") === "MEMBER" &&
        // Only under one's own prefix: someone else's route keeps the prefix it was given.
        (!draft.namespace || draft.namespace === suffixes.namespace) && (
          // A member's address starts with their 個人網址: the one place to change it.
          <p className="mt-1 text-[13px] text-muted-foreground">
            <AppLink href="/account">更改個人網址</AppLink>
          </p>
        )}
    </FieldRow>
  );
}

const underDomain = (host: string, domains: readonly string[]) =>
  domains.some((domain) => host === domain || host.endsWith(`.${domain}`));

/**
 * The address alone, edited from a route's 概覽: `<label>.<suffix>`, or a custom domain whose
 * DNS A record points at the public address. A name under the lab's domains is an
 * administrator's; everyone else sees such a host as it is.
 */
export function HostFields(props: Props) {
  const { draft, set, suffixes, labDomains = [], labDomainsAllowed = false } = props;
  const custom = draft.customHost ?? null;
  // Picked 自訂網域 but nothing typed yet: the field shows, the choice stays on it.
  const [picked, setPicked] = useState(custom !== null);
  const [initial] = useState(custom);
  if (initial && underDomain(initial, labDomains) && !labDomainsAllowed)
    return (
      <Section label="網址" footer="這個網域只有管理員可以變更。">
        <ValueRow label="網址" value={initial} mono />
      </Section>
    );
  const label = draft.hostnameLabel || "名稱";
  return (
    <>
      <ZoneRows {...props} />
      <Section caption="網域">
        <ChoiceRows
          name="route-domain"
          value={picked ? "custom" : "default"}
          onChange={(value) => {
            setPicked(value === "custom");
            set({ customHost: value === "custom" ? (initial ?? "") || null : null });
          }}
          options={[
            {
              value: "default",
              label: <span className={mono}>{`${label}.${parentOf(suffixes, draft)}`}</span>,
              hint: "預設",
            },
            { value: "custom", label: "自訂網域", hint: "使用自己的網域" },
          ]}
        />
      </Section>
      {picked ? (
        <CustomHostFields {...props} />
      ) : (
        <Section label="網址" footer="小寫英數與連字號；舊網址會立即停止運作。">
          <HostRow {...props} />
        </Section>
      )}
    </>
  );
}

/** The custom domain, where its A record must point, and its DNS check. */
function CustomHostFields({
  draft,
  set,
  wanAddress = null,
  labDomains = [],
  labDomainsAllowed = false,
  routeId,
  hostCheck = null,
  onHostCheck,
}: Props) {
  const host = (draft.customHost ?? "").trim().toLowerCase().replace(/\.$/, "");
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const adminOnly = host !== "" && underDomain(host, labDomains) && !labDomainsAllowed;
  const notWan = draft.ingress !== "WAN";
  async function recheck() {
    if (!host || checking) return;
    setChecking(true);
    setCheckError("");
    try {
      onHostCheck?.(await checkCustomHost(host, routeId));
    } catch (failure) {
      onHostCheck?.(null);
      setCheckError(routeErrorMessage(failure, "暫時無法檢查，請稍後再試。"));
    } finally {
      setChecking(false);
    }
  }
  const shown = hostCheck && hostCheck.host === host ? hostCheck : null;
  return (
    <>
      <Section
        caption="自訂網域"
        info={
          <>
            在網域的 DNS 新增 A 記錄指向這個位址，只用 DNS、不經 Cloudflare 代理。儲存前會先確認。{" "}
            <DocLink variant="info" topic="app-kinds" section="custom-domain" />
          </>
        }
        footer={
          notWan
            ? routeErrors.custom_host_needs_wan
            : wanAddress
              ? "只用 DNS，不要開啟 Cloudflare 代理。"
              : routeErrors.custom_host_unavailable
        }
      >
        <FieldRow
          id="route-custom-host"
          label="網域"
          hint={adminOnly ? routeErrors.custom_host_admin_only : undefined}
        >
          <input
            id="route-custom-host"
            value={draft.customHost ?? ""}
            onChange={(event) => {
              set({ customHost: event.target.value.replace(/\s/g, "").toLowerCase() || null });
              onHostCheck?.(null);
              setCheckError("");
            }}
            maxLength={253}
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="wiki.example.org"
            className={cn(insetControl, mono)}
          />
        </FieldRow>
        {wanAddress && <CopyRow label="A 記錄" value={wanAddress} mono stack={false} />}
      </Section>
      {host && wanAddress && !notWan && !adminOnly && (
        <Section
          label="DNS"
          footer={checkError || (shown && !shown.ok ? customHostDnsText(shown) : undefined)}
        >
          {shown && (
            <ValueRow
              label="DNS"
              value={shown.ok ? "已指向此處" : "尚未指向此處"}
              tone={shown.ok ? "good" : "bad"}
            />
          )}
          {!shown?.ok && (
            <ActionRow
              label={shown || checkError ? "重新檢查" : "檢查 DNS"}
              busy={checking}
              onClick={() => void recheck()}
            />
          )}
        </Section>
      )}
    </>
  );
}

export function IngressFields({
  draft,
  set,
  wanConfigured = false,
  wanAddress = null,
}: Pick<Props, "draft" | "set" | "wanConfigured" | "wanAddress">) {
  // Infrastructure is always on the public entrance (signed in), so there is nothing to pick.
  if (draft.zone === "INFRA") return null;
  return (
    <div data-tour="route-ingress">
      <Section
        caption="入口"
        info="從哪裡可以連到這個網址；誰能登入另外設定。"
        footer={
          draft.ingress !== "WAN"
            ? undefined
            : wanConfigured
              ? `WAN 位址 ${wanAddress}，不會自動修改 DNS 或防火牆。`
              : `WAN 入口尚未啟用${wanAddress ? `（預計使用 ${wanAddress}）` : ""}，路由會在啟用後生效。`
        }
      >
        <ChoiceRows
          name="route-ingress"
          value={draft.ingress ?? "WAN"}
          onChange={(ingress) => set({ ingress })}
          options={[
            { value: "WAN", label: "公開網路（WAN）", hint: "從校外直接連入", icon: Globe },
            { value: "INTERNAL", label: "內網／VPN", hint: "實驗室網路或 VPN", icon: Network },
          ]}
        />
      </Section>
    </div>
  );
}

const ipv4 = (text: string) => {
  const parts = text.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255))
    return null;
  return parts.reduce((total, part) => total * 256 + Number(part), 0);
};
/** False when an IPv4 address lies outside every approved IPv4 network (IPv6 left to the server). */
function inNetworks(host: string, networks: UpstreamNetwork[]) {
  const address = ipv4(host);
  if (address === null) return true;
  return networks.some((network) => {
    const [base = "", bits = ""] = network.cidr.split("/");
    const start = ipv4(base);
    if (start === null) return false;
    const size = 2 ** (32 - Number(bits));
    return address >= start && address < start + size;
  });
}

type Address = NonNullable<Draft["upstream"]>;
type Machine = NonNullable<Draft["machine"]>;
const emptyAddress: Address = { scheme: "http", host: "", port: 0, insecure: false };
const emptyMachine: Machine = { machineId: "", service: "", mode: "AUTO" };

/** What 直接連線 can reach, the security point (說明 › 開放的範圍 says the same). */
const reach = help.find((section) => section.id === "reach")!;
const reachInfo = (
  <>
    {reach.info} <DocLink variant="info" topic={reach.doc.topic} section={reach.doc.section} />
  </>
);

/** The route's target: an IP address, or a service on a HsuLab Connect machine. */
export function TargetFields(props: Props) {
  const { draft, set } = props;
  // 直接連線 only reaches approved networks; with none, HsuLab Connect is the way in.
  const directAllowed = props.allowAnyUpstream || props.networks.length > 0;
  // Switching back and forth keeps what was typed for the other kind.
  const [lastAddress, setLastAddress] = useState<Address>(draft.upstream ?? emptyAddress);
  const [lastMachine, setLastMachine] = useState<Machine>(draft.machine ?? emptyMachine);
  const kind = draft.machine ? "machine" : "address";
  return (
    <>
      {props.via ? (
        kind === "address" && (
          <Footnote className="mt-0 mb-5" infoLabel={reach.title} info={reachInfo}>
            {reach.line}
          </Footnote>
        )
      ) : (
        <Section caption="連線方式" info={reachInfo} footer={reach.line}>
          <ChoiceRows
            name="route-target-kind"
            value={kind}
            onChange={(next) => {
              if (next === kind) return;
              if (next === "machine") {
                if (draft.upstream) setLastAddress(draft.upstream);
                set({ upstream: null, machine: lastMachine });
              } else {
                if (draft.machine) setLastMachine(draft.machine);
                set({ machine: null, upstream: lastAddress });
              }
            }}
            options={[
              {
                value: "address",
                label: connections.address.name,
                hint: directAllowed ? connections.address.line : "管理員設定網段後才能使用。",
                icon: Server,
                disabled: !directAllowed && kind !== "address",
              },
              {
                value: "machine",
                label: connections.machine.name,
                hint: connections.machine.line,
                icon: Laptop,
              },
            ]}
          />
        </Section>
      )}
      {draft.upstream && <AddressFields {...props} upstream={draft.upstream} />}
      {draft.machine && (
        <MachineFields
          machine={draft.machine}
          port={draft.machinePort}
          set={set}
          scope={props.machineScope ?? "mine"}
          viewer={props.viewer}
          onTyping={props.onTyping}
        />
      )}
    </>
  );
}

const machineModes: { value: Machine["mode"]; label: string; hint: string; icon: LucideIcon }[] = [
  { value: "AUTO", label: paths.AUTO.name, hint: paths.AUTO.line, icon: Workflow },
  { value: "DIRECT", label: paths.DIRECT.name, hint: paths.DIRECT.line, icon: Cable },
  { value: "TUNNEL", label: paths.TUNNEL.name, hint: paths.TUNNEL.line, icon: RouteIcon },
];

const SERVICE_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const MACHINE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether the target step can go on: a machine route needs a machine and a service. */
export function targetReady(draft: Pick<Draft, "machine" | "upstream">): boolean {
  if (!draft.machine) {
    // 直接連線: a port in range (the field may be empty while editing).
    const port = draft.upstream?.port ?? 0;
    return !draft.upstream || (Number.isInteger(port) && port >= 1 && port <= 65535);
  }
  return MACHINE_ID.test(draft.machine.machineId) && SERVICE_NAME.test(draft.machine.service);
}

function MachineFields({
  machine,
  port,
  set,
  scope,
  viewer,
  onTyping,
}: {
  machine: Machine;
  port: number | undefined;
  set: Props["set"];
  scope: MachineScope;
  viewer?: Viewer;
  onTyping?: Props["onTyping"];
}) {
  const update = (patch: Partial<Machine>) => set({ machine: { ...machine, ...patch } });
  return (
    <>
      <Suspense
        fallback={
          <DelayedFallback>
            <ListSkeleton variant="navigation" caption rows={2} />
          </DelayedFallback>
        }
      >
        <MachinePicker
          target={{ machineId: machine.machineId, service: machine.service, port }}
          scope={scope}
          onChange={({ port: machinePort, ...target }) =>
            set({ machine: { ...machine, ...target }, machinePort })
          }
          viewer={viewer}
          onTyping={onTyping}
          fallback={<ManualMachineFields machine={machine} update={update} />}
        />
      </Suspense>
      <Section
        caption="路徑"
        info="入口連到機器的方式。自動：能直連就直連，否則經中繼。只用直連時，應用需驗證 X-HsuLab-Identity。"
      >
        <ChoiceRows
          name="route-machine-mode"
          value={machine.mode}
          onChange={(mode) => update({ mode })}
          options={machineModes}
        />
      </Section>
    </>
  );
}

/** Typing the machine ID and service, for when HsuLab Connect cannot list the machines. */
function ManualMachineFields({
  machine,
  update,
}: {
  machine: Machine;
  update: (patch: Partial<Machine>) => void;
}) {
  const badId = machine.machineId !== "" && !MACHINE_ID.test(machine.machineId);
  const badService = machine.service !== "" && !SERVICE_NAME.test(machine.service);
  return (
    <Section caption="機器" info="機器 ID 在機器頁面上可複製。服務須在機器政策開放公開路由。">
      <FieldRow
        id="route-machine"
        label="機器 ID"
        stacked
        hint={badId ? <span className="text-destructive">格式不正確</span> : undefined}
      >
        <input
          id="route-machine"
          value={machine.machineId}
          onChange={(event) => update({ machineId: event.target.value.trim().toLowerCase() })}
          required
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10"
          aria-invalid={badId}
          className={cn(insetControl, "h-9", mono)}
        />
      </FieldRow>
      <FieldRow
        id="route-service"
        label="服務"
        hint={badService ? <span className="text-destructive">小寫英數與連字號</span> : undefined}
      >
        <input
          id="route-service"
          value={machine.service}
          onChange={(event) =>
            update({ service: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })
          }
          required
          maxLength={40}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="jupyter"
          aria-invalid={badService}
          className={cn(insetControl, mono)}
        />
      </FieldRow>
    </Section>
  );
}

/** A Kubernetes Service name as the API accepts it: `<svc>.<ns>.svc[.cluster.local]`. */
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
export const SERVICE_HOST = new RegExp(`^${LABEL}\\.${LABEL}\\.svc(?:\\.cluster\\.local)?$`);

type HostKind = "ip" | "service";
const hostKinds = [
  { value: "ip", label: "IP 位址" },
  { value: "service", label: "叢集內服務" },
] as const;

function AddressFields({
  set,
  networks,
  allowAnyUpstream,
  upstream,
}: Props & { upstream: Address }) {
  const setUpstream = (patch: Partial<Address>) => set({ upstream: { ...upstream, ...patch } });
  const [hostKind, setHostKind] = useState<HostKind>(
    SERVICE_HOST.test(upstream.host) ? "service" : "ip",
  );
  // Switching keeps what was typed for the other kind.
  const [otherHost, setOtherHost] = useState("");
  const service = hostKind === "service";
  const outside = !service && !allowAnyUpstream && !inNetworks(upstream.host, networks);
  const badName = service && upstream.host !== "" && !SERVICE_HOST.test(upstream.host);
  const allowed = networks.map((network) => network.cidr).join("、") || "尚未設定";
  const tls = "入口一律 HTTPS；選 HTTP 時到目的服務不加密。";
  return (
    <Section
      caption="位址"
      info={
        service
          ? `叢集內的 Service，以名稱連線，服務重建後仍有效。名稱須解析到 Service 位址（10.43.0.0/16），不接受 ExternalName 與系統命名空間；解析不到時先儲存，等服務出現才開放。NetworkPolicy 請允許 Traefik 與 portal-gateway-agent 連入。${tls}`
          : allowAnyUpstream
            ? `可直接填 IPv4 或 IPv6；本機、metadata、Kubernetes API、控制節點、入口 VIP 與封鎖位址仍禁止。${tls}`
            : `只接受 IP，避免 DNS 被改指向別處。須在可轉送網段內：${allowed}。${tls}`
      }
    >
      <FieldRow label="目的地">
        <Segmented
          label="目的地"
          value={hostKind}
          options={hostKinds}
          onChange={(next) => {
            if (next === hostKind) return;
            setOtherHost(upstream.host);
            setUpstream({ host: otherHost });
            setHostKind(next);
          }}
        />
      </FieldRow>
      <FieldRow id="route-scheme" label="協定">
        <InsetSelect
          id="route-scheme"
          value={upstream.scheme}
          onChange={(event) => {
            const scheme = event.target.value as Address["scheme"];
            setUpstream({ scheme, insecure: scheme === "https" && upstream.insecure });
          }}
        >
          <option value="http">HTTP</option>
          <option value="https">HTTPS</option>
        </InsetSelect>
      </FieldRow>
      <FieldRow
        id="route-ip"
        label={service ? "服務名稱" : "IP 位址"}
        hint={
          outside ? (
            <span className="text-destructive">不在可轉送網段（{allowed}）</span>
          ) : service ? (
            <span className={cn(badName && "text-destructive")}>服務.命名空間.svc</span>
          ) : undefined
        }
      >
        <input
          id="route-ip"
          value={upstream.host}
          onChange={(event) =>
            setUpstream({
              host: service ? event.target.value.trim().toLowerCase() : event.target.value.trim(),
            })
          }
          required
          inputMode={service ? "url" : "text"}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={service ? "grafana.monitoring.svc" : "10.70.50.20"}
          aria-invalid={outside || badName}
          className={cn(insetControl, mono)}
        />
      </FieldRow>
      <FieldRow id="route-port" label="連接埠">
        <NumberInput
          id="route-port"
          min={1}
          max={65535}
          // 0 is the empty field (a new route has no port yet).
          value={upstream.port ? String(upstream.port) : ""}
          onChange={(text) => setUpstream({ port: text === "" ? 0 : Number(text) })}
          placeholder="8080"
          className={cn(insetControl, mono)}
        />
      </FieldRow>
      {upstream.scheme === "https" && (
        <ToggleRow
          label="接受自簽憑證"
          checked={upstream.insecure}
          onChange={(insecure) => setUpstream({ insecure })}
        />
      )}
    </Section>
  );
}

export const roleOptions = (roles: Role[]) =>
  roles.map((role) => ({ key: role.key, label: role.label }));

export function AccessFields({ draft, set, roles }: Props) {
  return (
    <>
      <Section
        label="存取保護"
        footer={
          draft.access === "PUBLIC" ? (
            <span className="text-warning">任何人都能開啟，請確認服務本身有保護。</span>
          ) : undefined
        }
      >
        <ChoiceRows
          name="route-access"
          value={draft.access}
          onChange={(access) => set({ access })}
          // Infrastructure always asks for a sign-in.
          options={accessOptions
            .filter(({ value }) => draft.zone !== "INFRA" || value !== "PUBLIC")
            .map(({ value, label, hint, icon }) => ({ value, label, hint, icon }))}
        />
      </Section>
      {draft.access === "SSO_ROLES" && (
        <Section caption="可開啟的角色" info="至少選一個。角色在「成員」指派，改動立即生效。">
          <CheckRows
            options={roleOptions(roles)}
            value={draft.accessRoles}
            onChange={(accessRoles) => set({ accessRoles })}
          />
        </Section>
      )}
    </>
  );
}

export function AllowlistFields({ draft, set }: Props) {
  return (
    <Section
      caption="來源 IP 限制"
      info="每行一個 IP 或 CIDR，例如 140.116.0.0/16（成大校內）。其他來源會看到 403。"
      footer="留空不限制。"
    >
      <FieldRow id="route-allowlist" label="允許的來源" stacked>
        <textarea
          id="route-allowlist"
          value={draft.allowlistText}
          onChange={(event) => set({ allowlistText: event.target.value })}
          rows={5}
          spellCheck={false}
          autoCapitalize="off"
          placeholder={"140.116.0.0/16\n203.0.113.7"}
          className={cn(insetText, mono)}
        />
      </FieldRow>
    </Section>
  );
}

export function ListingFields({ draft, set, roles, categories = [] }: Props) {
  const choices = sortCategories([DEFAULT_CATEGORY, ...categories]);
  return (
    <>
      <Section label="入口">
        <ToggleRow
          label="顯示在入口"
          checked={draft.listed}
          onChange={(listed) => set({ listed })}
        />
      </Section>
      {draft.listed && (
        <Section caption="誰在入口看得到" info="只決定會不會出現在我的應用，不影響誰能開啟。">
          <CheckRows
            options={roleOptions(roles)}
            value={draft.directoryRoles}
            onChange={(directoryRoles) => set({ directoryRoles })}
          />
        </Section>
      )}
      {draft.listed && (
        <CategoryField
          id="route-category"
          value={draft.category ?? ""}
          categories={choices}
          onChange={(category) => set({ category })}
        />
      )}
    </>
  );
}

export const sectionMeta: Record<
  RouteSection,
  {
    title: string;
    info: string;
    Fields: (props: Props) => React.ReactNode;
    keys: (keyof AppRouteInput)[];
  }
> = {
  general: {
    title: "網址",
    info: "改網址後，舊網址會立即停止運作。",
    Fields: HostFields,
    keys: ["hostnameLabel", "customHost"],
  },
  ingress: {
    title: "入口",
    info: "內網／VPN 或 WAN 直連；與登入權限分開。",
    Fields: IngressFields,
    keys: ["ingress"],
  },
  target: {
    title: "目的服務",
    info: "請求會轉給這個服務。IP 位址會先從閘道測試連線。",
    Fields: TargetFields,
    keys: ["upstream", "machine"],
  },
  allowlist: {
    title: "來源 IP 限制",
    info: "只允許特定網路連入，例如只限校內。",
    Fields: AllowlistFields,
    keys: ["sourceAllowlist"],
  },
};
