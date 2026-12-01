import { lazy, Suspense, useState } from "react";
import { DEFAULT_CATEGORY, sortCategories } from "@/lib/application-category";
import {
  Cable,
  Globe,
  Laptop,
  Network,
  Lock,
  LockOpen,
  Route as RouteIcon,
  Server,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { suffixOf } from "../client";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { AppRouteInput, UpstreamNetwork } from "../client";
import type { RouteSection } from "../lib/sub-path";
import { CategoryField } from "@/components/category-field";
import { Field, settingsInput } from "@/components/settings-page";
import type { MachineScope } from "./machine-picker";
import { accessOptions, ChoiceList, RoleChips, type Role } from "./shared";

export type { MachineScope } from "./machine-picker";

// HsuLab Connect's client loads only when a route goes to a machine.
const MachinePicker = lazy(() =>
  import("./machine-picker").then((module) => ({ default: module.MachinePicker })),
);

/** The form state: the API input, with the allowlist as typed (one entry per line). */
export type Draft = Omit<AppRouteInput, "sourceAllowlist"> & { allowlistText: string };

export const toInput = (draft: Draft): AppRouteInput => {
  const { allowlistText, ...rest } = draft;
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
  suffixes: { wan: string; internal: string };
  roles: Role[];
  networks: UpstreamNetwork[];
  allowAnyUpstream: boolean;
  wanConfigured?: boolean;
  wanAddress?: string | null;
  /** The shared category list (see getAppCategories). */
  categories?: string[];
  /** Whose machines a machine service may come from; `mine` when not given. */
  machineScope?: MachineScope;
};

const inputClass = settingsInput;

/** Name and address: the first step of a new route. */
export function GeneralFields(props: Props) {
  const { draft, set } = props;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Field id="route-name" label="名稱" info="也是 Portal 入口上顯示的名稱。">
        <Input
          id="route-name"
          value={draft.name}
          onChange={(event) => set({ name: event.target.value })}
          required
          maxLength={120}
          placeholder="例如：Jupyter"
          className={inputClass}
        />
      </Field>
      <HostFields {...props} />
    </div>
  );
}

export function HostFields({ draft, set, suffixes }: Props) {
  // The address follows the entrance: public under one wildcard, internal under another.
  const suffix = suffixOf(suffixes, draft.ingress);
  return (
    <Field
      id="route-host"
      label="網址"
      info={`小寫英數與連字號，只能一層；萬用憑證涵蓋 *.${suffix}。改網址後，舊網址會立即停止運作。`}
    >
      <div
        data-tour="route-host"
        className="flex h-12 items-center rounded-xl border border-input bg-card pr-3 focus-within:ring-2 focus-within:ring-ring/40"
      >
        <span className="pl-3 font-mono text-sm text-muted-foreground">https://</span>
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
          className="h-full min-w-0 flex-1 bg-transparent font-mono text-[15px] outline-none"
        />
        <span className="max-w-[45%] truncate font-mono text-sm text-muted-foreground">
          .{suffix}
        </span>
      </div>
    </Field>
  );
}

export function IngressFields({
  draft,
  set,
  wanConfigured = false,
  wanAddress = null,
}: Pick<Props, "draft" | "set" | "wanConfigured" | "wanAddress">) {
  return (
    <div data-tour="route-ingress" className="grid gap-4">
      <Field label="入口方式" info="從哪裡可以連到這個網址；與誰可以登入分開設定。">
        <ChoiceList
          name="route-ingress"
          value={draft.ingress ?? "WAN"}
          onChange={(ingress) => set({ ingress })}
          options={[
            {
              value: "WAN",
              label: "公開網路（WAN）",
              hint: "使用公網 IP，從校外直接連入",
              icon: Globe,
            },
            {
              value: "INTERNAL",
              label: "內網／VPN",
              hint: "只從實驗室網路或 VPN 連入",
              icon: Network,
            },
          ]}
        />
      </Field>
      {draft.ingress === "WAN" && (
        <output className="block text-sm text-muted-foreground">
          {wanConfigured
            ? `WAN 位址：${wanAddress}。此應用的 DNS-only A 記錄需指向這個位址，並開放對外 HTTPS 轉送。儲存路由不會自動修改 DNS 或防火牆。`
            : `WAN 入口尚未啟用${wanAddress ? `（預計使用 ${wanAddress}）` : ""}，路由會在啟用後生效。`}
        </output>
      )}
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
const emptyAddress: Address = { scheme: "http", host: "", port: 80, insecure: false };
const emptyMachine: Machine = { machineId: "", service: "", mode: "AUTO" };

/** The route's target: an IP address, or a service on a HsuLab Connect machine. */
export function TargetFields(props: Props) {
  const { draft, set } = props;
  // Switching back and forth keeps what was typed for the other kind.
  const [lastAddress, setLastAddress] = useState<Address>(draft.upstream ?? emptyAddress);
  const [lastMachine, setLastMachine] = useState<Machine>(draft.machine ?? emptyMachine);
  const kind = draft.machine ? "machine" : "address";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <ChoiceList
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
          { value: "address", label: "IP 位址", hint: "可轉送網段內的固定位址", icon: Server },
          {
            value: "machine",
            label: "機器上的服務",
            hint: "經 HsuLab Connect 連到登錄的機器",
            icon: Laptop,
          },
        ]}
      />
      {draft.upstream && <AddressFields {...props} upstream={draft.upstream} />}
      {draft.machine && (
        <MachineFields machine={draft.machine} set={set} scope={props.machineScope ?? "mine"} />
      )}
    </div>
  );
}

const machineModes: { value: Machine["mode"]; label: string; hint: string; icon: LucideIcon }[] = [
  { value: "AUTO", label: "自動", hint: "閘道連得到時直連，否則走 tunnel", icon: Workflow },
  {
    value: "DIRECT",
    label: "直連",
    hint: "直接連到機器；應用要自己驗證 X-HsuLab-Identity",
    icon: Cable,
  },
  { value: "TUNNEL", label: "tunnel", hint: "一律經由 HsuLab Connect 中繼", icon: RouteIcon },
];

const SERVICE_NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const MACHINE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Whether the target step can go on: a machine route needs a machine and a service. */
export function targetReady(draft: Pick<Draft, "machine">): boolean {
  if (!draft.machine) return true;
  return MACHINE_ID.test(draft.machine.machineId) && SERVICE_NAME.test(draft.machine.service);
}

function MachineFields({
  machine,
  set,
  scope,
}: {
  machine: Machine;
  set: Props["set"];
  scope: MachineScope;
}) {
  const update = (patch: Partial<Machine>) => set({ machine: { ...machine, ...patch } });
  return (
    <>
      <Suspense fallback={<Skeleton className="h-16 rounded-2xl" />}>
        <MachinePicker
          target={machine}
          scope={scope}
          onChange={update}
          fallback={<ManualMachineFields machine={machine} update={update} />}
        />
      </Suspense>
      <Field label="連線方式">
        <ChoiceList
          name="route-machine-mode"
          value={machine.mode}
          onChange={(mode) => update({ mode })}
          options={machineModes}
        />
      </Field>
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
    <>
      <Field id="route-machine" label="機器 ID" info="機器頁面上「機器 ID」旁的複製按鈕。">
        <Input
          id="route-machine"
          value={machine.machineId}
          onChange={(event) => update({ machineId: event.target.value.trim().toLowerCase() })}
          required
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10"
          aria-invalid={badId}
          className={`${inputClass} font-mono`}
        />
        {badId && <p className="text-[12px] text-destructive">機器 ID 的格式不正確</p>}
      </Field>
      <Field
        id="route-service"
        label="服務"
        info="機器政策裡的服務名稱。只有政策開放公開路由的服務可以附加。"
      >
        <Input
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
          className={`${inputClass} font-mono`}
        />
        {badService && (
          <p className="text-[12px] text-destructive">小寫英數與連字號，不能以連字號開頭或結尾</p>
        )}
      </Field>
    </>
  );
}

function AddressFields({
  set,
  networks,
  allowAnyUpstream,
  upstream,
}: Props & { upstream: Address }) {
  const setUpstream = (patch: Partial<Address>) => set({ upstream: { ...upstream, ...patch } });
  return (
    <>
      <Field
        label="通訊協定"
        info="目的服務本身是否有 TLS。入口一律使用 HTTPS；選擇 HTTP 時，到目的服務的連線不加密。"
      >
        <ChoiceList
          name="route-scheme"
          value={upstream.scheme}
          onChange={(scheme) =>
            setUpstream({ scheme, insecure: scheme === "https" && upstream.insecure })
          }
          options={[
            { value: "http", label: "HTTP", icon: LockOpen },
            { value: "https", label: "HTTPS", icon: Lock },
          ]}
        />
      </Field>
      <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
        <Field
          id="route-ip"
          label="IP 位址"
          info={
            allowAnyUpstream
              ? "可直接指定 IPv4 或 IPv6，包含一般 Pod／Service IP，不需預先登錄網段；本機、metadata、Kubernetes API、控制節點、入口 VIP、本代理與管理員封鎖位址仍禁止。"
              : `只接受 IP，避免 DNS 被改指向別處。須在可轉送網段內：${
                  networks.map((network) => network.cidr).join("、") || "尚未設定"
                }。`
          }
        >
          <Input
            id="route-ip"
            value={upstream.host}
            onChange={(event) => setUpstream({ host: event.target.value.trim() })}
            required
            inputMode="text"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="10.70.50.20"
            aria-invalid={!allowAnyUpstream && !inNetworks(upstream.host, networks)}
            className={`${inputClass} font-mono`}
          />
          {!allowAnyUpstream && !inNetworks(upstream.host, networks) && (
            <p className="text-[12px] text-destructive">
              不在可轉送網段（
              {networks.map((network) => network.cidr).join("、") || "尚未設定"}）
            </p>
          )}
        </Field>
        <Field id="route-port" label="連接埠">
          <Input
            id="route-port"
            type="number"
            inputMode="numeric"
            min={1}
            max={65535}
            value={upstream.port}
            onChange={(event) => setUpstream({ port: Number(event.target.value) })}
            required
            className={`${inputClass} font-mono`}
          />
        </Field>
      </div>
      {upstream.scheme === "https" && (
        <label
          htmlFor="route-insecure"
          className="flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl bg-card px-4 py-3"
        >
          <span className="min-w-0 flex-1 text-[15px] font-medium">接受自簽憑證</span>
          <Switch
            id="route-insecure"
            checked={upstream.insecure}
            onCheckedChange={(insecure) => setUpstream({ insecure })}
          />
        </label>
      )}
    </>
  );
}

export function AccessFields({ draft, set, roles }: Props) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <ChoiceList
        name="route-access"
        value={draft.access}
        onChange={(access) => set({ access })}
        options={accessOptions}
      />
      {draft.access === "SSO_ROLES" && (
        <Field label="可開啟的角色" info="至少選一個。角色在「帳號與角色」指派，改動立即生效。">
          <RoleChips
            label="可開啟的角色"
            roles={roles}
            value={draft.accessRoles}
            onChange={(accessRoles) => set({ accessRoles })}
          />
        </Field>
      )}
      {draft.access === "PUBLIC" && (
        <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">
          任何人都能開啟，請確認服務本身有保護。
        </p>
      )}
    </div>
  );
}

export function AllowlistFields({ draft, set }: Props) {
  return (
    <Field
      id="route-allowlist"
      label="允許的來源 IP"
      info="每行一個 IP 或 CIDR，例如 140.116.0.0/16（成大校內）。留空不限制；其他來源會看到 403。"
    >
      <Textarea
        id="route-allowlist"
        value={draft.allowlistText}
        onChange={(event) => set({ allowlistText: event.target.value })}
        rows={6}
        spellCheck={false}
        autoCapitalize="off"
        placeholder={"140.116.0.0/16\n203.0.113.7"}
        className="rounded-xl bg-card font-mono text-[15px]"
      />
    </Field>
  );
}

export function ListingFields({ draft, set, roles, categories = [] }: Props) {
  const choices = sortCategories([DEFAULT_CATEGORY, ...categories]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <label
        htmlFor="route-listed-field"
        className="flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl bg-card px-4 py-3"
      >
        <span className="min-w-0 flex-1 text-[15px] font-medium">顯示在入口</span>
        <Switch
          id="route-listed-field"
          checked={draft.listed}
          onCheckedChange={(listed) => set({ listed })}
        />
      </label>
      {draft.listed && (
        <Field label="誰在入口看得到" info="只決定入口列表的可見性，不影響誰能開啟。">
          <RoleChips
            label="誰在入口看得到"
            roles={roles}
            value={draft.directoryRoles}
            onChange={(directoryRoles) => set({ directoryRoles })}
          />
        </Field>
      )}
      {draft.listed && (
        <CategoryField
          id="route-category"
          value={draft.category ?? ""}
          categories={choices}
          onChange={(category) => set({ category })}
        />
      )}
    </div>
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
    keys: ["hostnameLabel"],
  },
  ingress: {
    title: "入口方式",
    info: "選擇內網／VPN 或外部 WAN 直連；與登入權限分開。",
    Fields: IngressFields,
    keys: ["ingress"],
  },
  target: {
    title: "目的服務",
    info: "網址的請求會轉給這個服務。IP 位址會在儲存前先從閘道測試連線。",
    Fields: TargetFields,
    keys: ["upstream", "machine"],
  },
  access: {
    title: "誰可以開啟",
    info: "登入經 HsuLab SSO。儲存後立即生效。",
    Fields: AccessFields,
    keys: ["access", "accessRoles"],
  },
  allowlist: {
    title: "來源 IP 限制",
    info: "只允許特定網路連入，例如只限校內。",
    Fields: AllowlistFields,
    keys: ["sourceAllowlist"],
  },
};
