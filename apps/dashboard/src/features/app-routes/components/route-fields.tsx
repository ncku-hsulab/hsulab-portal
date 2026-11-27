import { Globe, Network, Lock, LockOpen } from "lucide-react";
import { suffixOf } from "../client";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { AppRouteInput, UpstreamNetwork } from "../client";
import type { RouteSection } from "../lib/sub-path";
import { Field, settingsInput } from "@/components/settings-page";
import { accessOptions, ChoiceList, RoleChips, type Role } from "./shared";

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

/** Where new routes are listed in 我的應用, with the lab's other services. */
export const DEFAULT_CATEGORY = "實驗室服務";

type Props = {
  draft: Draft;
  set: (patch: Partial<Draft>) => void;
  suffixes: { wan: string; internal: string };
  roles: Role[];
  networks: UpstreamNetwork[];
  allowAnyUpstream: boolean;
  wanConfigured?: boolean;
  wanAddress?: string | null;
  /** Categories already used in 我的應用, offered while typing. */
  categories?: string[];
};

const inputClass = settingsInput;

export function GeneralFields({ draft, set, suffixes }: Props) {
  // The address follows the entrance: public under one wildcard, internal under another.
  const suffix = suffixOf(suffixes, draft.ingress);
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
      <Field
        id="route-host"
        label="網址"
        info={`小寫英數與連字號，只能一層；萬用憑證涵蓋 *.${suffix}。改網址後，舊網址在下次套用時停止運作。`}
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
    </div>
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
      <Field label="入口方式" info="與誰可以登入分開設定；變更在套用後生效。">
        <ChoiceList
          name="route-ingress"
          value={draft.ingress ?? "INTERNAL"}
          onChange={(ingress) => set({ ingress })}
          options={[
            {
              value: "INTERNAL",
              label: "內網／VPN",
              hint: "從實驗室網路或 VPN 連入",
              icon: Network,
            },
            {
              value: "WAN",
              label: "外部可訪問",
              hint: "使用公網 IP，從校外直接連入",
              icon: Globe,
            },
          ]}
        />
      </Field>
      {draft.ingress === "WAN" && (
        <output className="block text-sm text-muted-foreground">
          {wanConfigured
            ? `WAN 位址：${wanAddress}。此應用的 DNS-only A 記錄需指向這個位址，並開放對外 HTTPS 轉送。套用路由不會自動修改 DNS 或防火牆。`
            : `WAN 入口尚未配置${wanAddress ? `（預計使用 ${wanAddress}）` : ""}。可以先儲存，完成入口配置後才能套用；目前服務維持原有入口。`}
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

export function TargetFields({ draft, set, networks, allowAnyUpstream }: Props) {
  const upstream = draft.upstream;
  const setUpstream = (patch: Partial<Draft["upstream"]>) =>
    set({ upstream: { ...upstream, ...patch } });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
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
    </div>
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
  const choices = [...new Set([DEFAULT_CATEGORY, ...categories])];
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
        <Field id="route-category" label="類別" info="在我的應用裡和同類別的應用排在一起。">
          <Input
            id="route-category"
            value={draft.category ?? ""}
            onChange={(event) => set({ category: event.target.value })}
            onBlur={(event) => set({ category: event.target.value.trim() })}
            required
            maxLength={80}
            list="route-categories"
            className={inputClass}
          />
          <datalist id="route-categories">
            {choices.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </datalist>
        </Field>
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
    title: "名稱與網址",
    info: "改網址後，舊網址在下次套用時停止運作。",
    Fields: GeneralFields,
    keys: ["name", "hostnameLabel"],
  },
  ingress: {
    title: "入口方式",
    info: "選擇內網／VPN 或外部 WAN 直連；與登入權限分開。",
    Fields: IngressFields,
    keys: ["ingress"],
  },
  target: {
    title: "目的服務",
    info: "網址的請求會轉給這個服務；明確套用發布後生效。",
    Fields: TargetFields,
    keys: ["upstream"],
  },
  access: {
    title: "誰可以開啟",
    info: "登入經 HsuLab SSO。角色改動立即生效，模式改動在套用後生效。",
    Fields: AccessFields,
    keys: ["access", "accessRoles"],
  },
  allowlist: {
    title: "來源 IP 限制",
    info: "只允許特定網路連入，例如只限校內；套用後生效。",
    Fields: AllowlistFields,
    keys: ["sourceAllowlist"],
  },
  listing: {
    title: "顯示在入口",
    info: "決定是否出現在 Portal 應用列表、給誰看見、放在哪個類別；立即生效。",
    Fields: ListingFields,
    keys: ["listed", "directoryRoles", "category"],
  },
};
