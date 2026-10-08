import {
  ArrowRight,
  ArrowUpRight,
  HardDrive,
  KeyRound,
  Loader2,
  Plus,
  RotateCw,
  Search,
  ShieldCheck,
  UserRound,
  UsersRound,
  Plug,
} from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
  getUsers,
} from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { InfoTip } from "@/components/info-tip";
import { InitialAvatar } from "@/components/initial-avatar";
import { DataState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import {
  Breakable,
  Chip,
  LinkRow,
  ResourceList,
  type ResourceChip,
} from "@/components/resource-list";
import { ChoiceList, Group, SaveBar, SubHeader, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ViewTransition } from "@/components/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { SsoPage } from "@/features/applications/components/sso-settings-panel";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { useNestedPages } from "@/lib/nested-pages";
import { roleText } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { assignNas, getNasOverview, nasStatus, type NasAccount, type NasOverview } from "./client";

const BASE = "/admin/nas";
type View =
  | { name: "overview" }
  | { name: "sso" }
  | { name: "sso-edit" }
  | { name: "new" }
  | { name: "account"; id: string }
  | { name: "tier"; id: string };

function parseView(pathname: string): View {
  const parts = pathname.slice(BASE.length).split("/").filter(Boolean);
  if (parts[0] === "sso") return parts[1] === "edit" ? { name: "sso-edit" } : { name: "sso" };
  if (parts[0] === "new") return { name: "new" };
  if (parts[0] === "u" && parts[1] && /^[0-9a-f-]{36}$/.test(parts[1]))
    return parts[2] === "group"
      ? { name: "tier", id: parts[1] }
      : { name: "account", id: parts[1] };
  return { name: "overview" };
}
function viewPath(view: View): string {
  switch (view.name) {
    case "overview":
      return BASE;
    case "sso":
      return `${BASE}/sso`;
    case "sso-edit":
      return `${BASE}/sso/edit`;
    case "new":
      return `${BASE}/new`;
    case "account":
      return `${BASE}/u/${view.id}`;
    case "tier":
      return `${BASE}/u/${view.id}/group`;
  }
}
const depth = (view: View) =>
  view.name === "overview" ? 0 : view.name === "tier" || view.name === "sso-edit" ? 2 : 1;
function parentOf(view: View): View {
  if (view.name === "tier") return { name: "account", id: view.id };
  if (view.name === "sso-edit") return { name: "sso" };
  return { name: "overview" };
}

type Item = NasOverview["items"][number];
const tierLabel = { MEMBER: "NAS 成員", ADMIN: "NAS 管理員" } as const;
const statusTone: Record<NasAccount["status"], ResourceChip["tone"]> = {
  APPLYING: "warn",
  ACTIVE: "good",
  DISABLED: "neutral",
  ERROR: "bad",
};
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * NAS: the NAS app's single sign-on (set up here, never in the app directory) and the NAS
 * accounts Portal manages. Existing NAS accounts, groups and folder permissions stay as they are.
 */
export function NasAdminPage() {
  const [resource, reload] = useResource(getNasOverview, ["nas", "admin"], true, true);
  const { view, go, replace, back } = useNestedPages(parseView, viewPath);
  const up = () => back(parentOf(view));
  const reauth = useReauth();
  const [busy, setBusy] = useState(false);

  /** One change to one account; the server applies it on the NAS and verifies it. */
  async function assign(
    item: Pick<Item, "userId" | "version">,
    tier: Item["tier"],
    enabled: boolean,
  ) {
    setBusy(true);
    try {
      await reauth(() => assignNas(item.userId, { version: item.version, tier, enabled }));
      toast.success(enabled ? "NAS 帳號已更新" : "已停用 NAS 存取，帳號與檔案保留");
      return true;
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "NAS 設定沒有完成，請重新載入狀態後再試。"));
      return false;
    } finally {
      reload();
      setBusy(false);
    }
  }

  if (resource.status !== "ready")
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader title="NAS" />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      </div>
    );
  const data = resource.value;
  const account = "id" in view ? data.items.find((item) => item.userId === view.id) : undefined;

  let content: React.ReactNode;
  if (view.name === "sso" || view.name === "sso-edit")
    content = data.app ? (
      <NasSso
        appId={data.app.id}
        editing={view.name === "sso-edit"}
        back={up}
        goEdit={() => go({ name: "sso-edit" })}
        onChange={reload}
      />
    ) : (
      <Missing text="尚未設定 NAS 單一登入" back={() => replace({ name: "overview" })} />
    );
  else if (view.name === "new")
    content = (
      <NewAccountView
        data={data}
        busy={busy}
        back={up}
        onCreate={async (userId, tier) => {
          if (await assign({ userId, version: 0 }, tier, true))
            replace({ name: "account", id: userId });
        }}
      />
    );
  else if ("id" in view && !account)
    content = <Missing text="找不到這個 NAS 帳號" back={() => replace({ name: "overview" })} />;
  else if (view.name === "account" && account)
    content = (
      <AccountView
        item={account}
        busy={busy}
        back={up}
        openTier={() => go({ name: "tier", id: account.userId })}
        onAssign={(tier, enabled) => assign(account, tier, enabled)}
      />
    );
  else if (view.name === "tier" && account)
    content = (
      <TierView
        key={account.userId}
        item={account}
        busy={busy}
        back={up}
        onSave={async (tier) => {
          if (await assign(account, tier, account.status !== "DISABLED")) up();
        }}
      />
    );
  else content = <OverviewView data={data} go={go} reload={reload} />;

  return (
    <ViewTransition viewKey={viewPath(view)} depth={depth(view)} className="max-w-3xl">
      {content}
    </ViewTransition>
  );
}

function Missing({ text, back }: { text: string; back: () => void }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
      <p className="mb-5 font-medium">{text}</p>
      <Button variant="outline" className="rounded-full" onClick={back}>
        回到 NAS
      </Button>
    </div>
  );
}

function OverviewView({
  data,
  go,
  reload,
}: {
  data: NasOverview;
  go: (view: View) => void;
  reload: () => void;
}) {
  return (
    <>
      <PageHeader
        title={
          <>
            NAS
            <InfoTip label="NAS" className="ml-1.5 -translate-y-0.5">
              Portal 只管理自己建立的 NAS 帳號與 NAS 單一登入；既有的 NAS
              帳號、群組與資料夾權限不變。
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button
              className="rounded-full"
              disabled={!data.configured}
              onClick={() => go({ name: "new" })}
            >
              <Plus />
              開通帳號
            </Button>
          </>
        }
      />
      {!data.configured && (
        <Notice tone="warning" className="mb-6">
          NAS 連線尚未設定，目前只能查看。
        </Notice>
      )}
      <SsoCard data={data} go={go} reload={reload} />
      <GroupMap data={data} />
      <Group title={`NAS 帳號 · ${data.items.length}`}>
        {data.items.length ? (
          <ResourceList
            label="NAS 帳號"
            onOpen={(href) => go({ name: "account", id: href.split("/").at(-1)! })}
            items={data.items.map((item) => ({
              href: viewPath({ name: "account", id: item.userId }),
              icon: item.tier === "ADMIN" ? ShieldCheck : UserRound,
              title: item.displayName,
              address: item.username,
              chips: [
                { label: nasStatus[item.status], tone: statusTone[item.status] },
                { label: tierLabel[item.tier], tone: item.tier === "ADMIN" ? "warn" : "info" },
              ],
              muted: item.status === "DISABLED",
            }))}
          />
        ) : (
          <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            還沒有由 Portal 開通的 NAS 帳號
          </p>
        )}
      </Group>
    </>
  );
}

/** The NAS app: set up once from here; it then appears in the app list for NAS account holders. */
function SsoCard({
  data,
  go,
  reload,
}: {
  data: NasOverview;
  go: (view: View) => void;
  reload: () => void;
}) {
  const reauth = useReauth();
  const [busy, setBusy] = useState(false);
  async function setUp() {
    setBusy(true);
    try {
      await reauth(() =>
        createApplication({
          slug: "nas",
          name: "NAS",
          description: "實驗室儲存空間（DSM）",
          category: "實驗室服務",
          type: "OIDC",
          url: data.dsmUrl,
          oidcClientId: data.clientId,
          roles: ["member", "admin"],
          directoryRoles: ["member", "admin"],
          protocolSettings: {
            type: "OIDC",
            redirectUris: [data.dsmUrl],
            postLogoutRedirectUris: [],
            authMethod: "client_secret_basic",
            signingAlgorithm: "ES256",
            scopes: ["openid", "profile", "email"],
            pkceRequired: true,
          },
        }),
      );
      toast.success("已建立 NAS 單一登入，確認設定後再啟用");
      reload();
      go({ name: "sso" });
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法建立 NAS 單一登入。"));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(enabled: boolean) {
    if (!data.app) return;
    setBusy(true);
    try {
      await (enabled ? enableApplication(data.app.id) : disableApplication(data.app.id));
      toast.success(enabled ? "NAS 已出現在帳號持有人的應用列表" : "已停用 NAS 單一登入");
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法更新。"));
    } finally {
      reload();
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="NAS 單一登入"
      className="mb-6 overflow-hidden rounded-3xl bg-card ring-1 ring-border/70"
    >
      <div className="flex items-start gap-3.5 p-5">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <HardDrive className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-[16px] font-semibold">
            NAS 單一登入
            <InfoTip label="NAS 單一登入">
              成員用 HsuLab 帳號登入 DSM。NAS 會自動出現在「有 NAS
              帳號的人」的應用列表，不在應用目錄新增或刪除。
            </InfoTip>
          </p>
          <a
            href={data.dsmUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-0.5 inline-flex items-center gap-1 font-mono text-[13px] text-muted-foreground [overflow-wrap:anywhere] hover:underline"
          >
            <Breakable text={hostOf(data.dsmUrl)} />
            <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
          </a>
        </div>
        {data.app && (
          <Chip
            label={data.app.enabled ? "啟用中" : "未啟用"}
            tone={data.app.enabled ? "good" : "neutral"}
          />
        )}
      </div>
      {data.app ? (
        <div className="divide-y divide-border border-t border-border">
          <SwitchRow
            id="nas-sso-enabled"
            title="啟用"
            hint={data.app.enabled ? undefined : "啟用後出現在有 NAS 帳號者的應用列表"}
            checked={data.app.enabled}
            disabled={busy}
            onChange={(enabled) => void toggle(enabled)}
          />
          <div className="flex min-h-16 items-center gap-3 px-4 py-3">
            <UsersRound className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">誰能登入</span>
              <span className="block text-[13px] text-muted-foreground">
                {roleText(data.app.roles.map((role) => role.key))}
                ，且已開通 NAS 帳號
              </span>
            </span>
          </div>
          <LinkRow
            href={viewPath({ name: "sso" })}
            icon={KeyRound}
            title="SSO 設定與憑證"
            summary={data.clientId}
            mono
            onOpen={() => go({ name: "sso" })}
          />
        </div>
      ) : (
        <div className="px-5 pb-5">
          <Button className="w-full rounded-full" disabled={busy} onClick={() => void setUp()}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus />}
            設定 NAS 單一登入
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * Which DSM group each NAS tier lands in. Fixed in the API: Portal only ever adds or removes
 * these two groups, and folder permissions follow the groups in DSM.
 */
function GroupMap({ data }: { data: NasOverview }) {
  return (
    <Group
      title="群組對應"
      info="NAS 權限由管理員逐一指派，不跟 Portal 角色自動連動（Portal 管理員不會自動成為 NAS 管理員）。Portal 只加入或移除這兩個群組，帳號的其他群組不變；共享資料夾權限在 DSM 依群組設定。"
    >
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
        {data.groups.map((row) => {
          const Icon = row.tier === "ADMIN" ? ShieldCheck : UserRound;
          return (
            <li key={row.tier} className="flex min-h-16 items-center gap-3 px-4 py-3">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">{tierLabel[row.tier]}</span>
                <span className="block text-[13px] text-muted-foreground">
                  {row.accounts} 個帳號
                </span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
              <code className="min-w-0 shrink text-right font-mono text-[13px] [overflow-wrap:anywhere]">
                {row.group}
              </code>
            </li>
          );
        })}
        {data.connector && (
          <li className="flex min-h-16 items-center gap-3 px-4 py-3">
            <Plug className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-[15px] font-medium">
                Portal 連線帳號
                <InfoTip label="Portal 連線帳號">
                  Portal 用這個 NAS 帳號建立帳號、調整上面兩個群組與設定密碼；只在伺服器端使用。
                </InfoTip>
              </span>
            </span>
            <code className="min-w-0 shrink text-right font-mono text-[13px] [overflow-wrap:anywhere]">
              {data.connector}
            </code>
          </li>
        )}
      </ul>
    </Group>
  );
}

/** The existing SSO pages, for the NAS app. */
function NasSso({
  appId,
  editing,
  back,
  goEdit,
  onChange,
}: {
  appId: string;
  editing: boolean;
  back: () => void;
  goEdit: () => void;
  onChange: () => void;
}) {
  const [apps, reload] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const [, setBusy] = useState(false);
  const onBusyChange = useCallback((value: boolean) => setBusy(value), []);
  if (apps.status !== "ready")
    return (
      <DataState
        status={apps.status}
        message={apps.status === "error" ? apps.message : undefined}
        onRetry={reload}
      />
    );
  const app = apps.value.find((item) => item.id === appId);
  if (!app) return <Missing text="找不到 NAS 應用" back={back} />;
  return (
    <SsoPage
      app={{ ...app, name: "NAS" }}
      editing={editing}
      back={back}
      goEdit={goEdit}
      onChange={onChange}
      onBusyChange={onBusyChange}
    />
  );
}

function AccountView({
  item,
  busy,
  back,
  openTier,
  onAssign,
}: {
  item: Item;
  busy: boolean;
  back: () => void;
  openTier: () => void;
  onAssign: (tier: Item["tier"], enabled: boolean) => Promise<boolean>;
}) {
  const [confirm, setConfirm] = useState<"disable" | "enable" | null>(null);
  return (
    <>
      <SubHeader back="NAS" onBack={back} title={item.displayName} />
      <section aria-label="NAS 帳號" className="mb-5 rounded-3xl bg-card p-5 ring-1 ring-border/70">
        <div className="flex flex-wrap gap-1.5">
          <Chip label={nasStatus[item.status]} tone={statusTone[item.status]} />
          <Chip label={tierLabel[item.tier]} tone={item.tier === "ADMIN" ? "warn" : "info"} />
        </div>
        <p className="mt-4 text-[12px] text-muted-foreground">NAS 帳號</p>
        <p className="mt-1 font-mono text-[18px] font-semibold [overflow-wrap:anywhere] select-all">
          {item.username}
        </p>
        <p className="mt-4 text-[12px] text-muted-foreground">Portal 帳號</p>
        <p className="mt-1 flex items-center gap-2 text-[15px]">
          <InitialAvatar name={item.displayName} className="size-6 text-[10px]" />
          {item.displayName}
          <span className="text-muted-foreground">@{item.portalUsername}</span>
        </p>
        {item.passwordSetAt && (
          <p className="mt-3 text-[13px] text-muted-foreground">
            SMB 密碼上次設定於 {new Date(item.passwordSetAt).toLocaleString()}
          </p>
        )}
      </section>

      {item.status === "ERROR" && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span className="min-w-0 flex-1">
            上次設定沒有完成{item.errorCode ? `（${item.errorCode}）` : ""}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={busy}
            onClick={() => void onAssign(item.tier, true)}
          >
            <RotateCw />
            重試
          </Button>
        </div>
      )}

      <Group
        title="存取"
        info="停用會保留 NAS 帳號與檔案，移除 Portal 管理的群組成員資格；既有連線何時結束由 DSM 決定。"
      >
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <SwitchRow
            id="nas-access"
            title="允許 NAS 存取"
            checked={item.status === "ACTIVE" || item.status === "APPLYING"}
            disabled={busy}
            onChange={(next) => setConfirm(next ? "enable" : "disable")}
          />
        </div>
      </Group>
      <Group title="設定">
        <DrillList
          label="NAS 帳號設定"
          onOpen={openTier}
          items={[
            {
              href: viewPath({ name: "tier", id: item.userId }),
              icon: ShieldCheck,
              title: "NAS 群組",
              summary:
                item.tier === "ADMIN" ? "管理員（administrators）" : "成員（hsulab_members）",
            },
          ]}
        />
      </Group>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        destructive={confirm === "disable"}
        busy={busy}
        title={confirm === "disable" ? "停用 NAS 存取？" : "恢復 NAS 存取？"}
        description={
          confirm === "disable"
            ? "保留帳號與檔案，關閉新的 DSM 與 SMB 登入。"
            : `重新加入${item.tier === "ADMIN" ? " administrators" : " hsulab_members"} 群組並啟用帳號。`
        }
        confirmLabel={confirm === "disable" ? "停用" : "恢復"}
        onConfirm={async () => {
          await onAssign(item.tier, confirm === "enable");
          setConfirm(null);
        }}
      />
    </>
  );
}

function TierView({
  item,
  busy,
  back,
  onSave,
}: {
  item: Item;
  busy: boolean;
  back: () => void;
  onSave: (tier: Item["tier"]) => Promise<void>;
}) {
  const [tier, setTier] = useState(item.tier);
  const [confirm, setConfirm] = useState(false);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        setConfirm(true);
      }}
    >
      <SubHeader
        back={item.displayName}
        onBack={back}
        title="NAS 群組"
        info="與 Portal 的管理員角色分開授予。變更時會先停用帳號、調整群組、確認後再啟用。"
      />
      <TierChoice value={tier} onChange={setTier} />
      <SaveBar label="儲存" busy={busy} disabled={tier === item.tier} />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive={tier === "ADMIN"}
        busy={busy}
        title={tier === "ADMIN" ? "授予 NAS 管理員？" : "改為 NAS 成員？"}
        description={
          tier === "ADMIN"
            ? "此人將能管理 DSM 並存取所有共享資料夾。"
            : "移除 administrators 群組，加入 hsulab_members。"
        }
        confirmLabel="確認"
        onConfirm={async () => {
          await onSave(tier);
          setConfirm(false);
        }}
      />
    </form>
  );
}

function TierChoice({
  value,
  onChange,
}: {
  value: Item["tier"];
  onChange: (tier: Item["tier"]) => void;
}) {
  return (
    <ChoiceList
      name="nas-tier"
      value={value}
      onChange={onChange}
      options={[
        {
          value: "MEMBER",
          label: "NAS 成員",
          hint: "依 hsulab_members 的資料夾權限",
          icon: UserRound,
        },
        { value: "ADMIN", label: "NAS 管理員", hint: "可管理 DSM 與所有資料夾", icon: ShieldCheck },
      ]}
    />
  );
}

/** Pick a Portal person, then their NAS group. */
function NewAccountView({
  data,
  busy,
  back,
  onCreate,
}: {
  data: NasOverview;
  busy: boolean;
  back: () => void;
  onCreate: (userId: string, tier: Item["tier"]) => Promise<void>;
}) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const load = useCallback((signal: AbortSignal) => getUsers(query, undefined, signal), [query]);
  const [users, reload] = useResource(load, ["nas", "users", query], true);
  const [userId, setUserId] = useState<string | null>(null);
  const [tier, setTier] = useState<Item["tier"]>("MEMBER");
  const [confirm, setConfirm] = useState(false);
  const taken = new Set(data.items.map((item) => item.userId));
  const candidates =
    users.status === "ready"
      ? users.value.items.filter((user) => user.status === "ACTIVE" && !taken.has(user.id))
      : [];
  const chosen = candidates.find((user) => user.id === userId);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (chosen) setConfirm(true);
  }

  return (
    <form onSubmit={submit}>
      <SubHeader
        back="NAS"
        onBack={back}
        title="開通 NAS 帳號"
        info="會為此人建立一個新的 NAS 帳號（不會沿用既有帳號），密碼由本人在「我的帳號 → NAS 帳號」設定。只列出已啟用、尚未開通的帳號。"
      />
      <Group title="誰">
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="flex min-h-14 items-center gap-3 border-b border-border px-4">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <Input
              aria-label="搜尋 Portal 帳號"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  setQuery(search.trim());
                }
              }}
              onBlur={() => setQuery(search.trim())}
              enterKeyHint="search"
              placeholder="姓名、帳號或 Email"
              className="h-12 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
          </div>
          {users.status !== "ready" ? (
            <div className="p-3">
              <DataState
                status={users.status}
                message={users.status === "error" ? users.message : undefined}
                onRetry={reload}
                rows={2}
              />
            </div>
          ) : candidates.length === 0 ? (
            <p className="px-4 py-4 text-sm text-muted-foreground">沒有可開通的帳號</p>
          ) : (
            <div
              role="radiogroup"
              aria-label="Portal 帳號"
              className="max-h-80 divide-y divide-border overflow-y-auto"
            >
              {candidates.map((user) => (
                <label
                  key={user.id}
                  className={cn(
                    "flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2 has-focus-visible:ring-2 has-focus-visible:ring-ring/40",
                    userId === user.id ? "bg-accent text-accent-foreground" : "hover:bg-muted",
                  )}
                >
                  <input
                    type="radio"
                    name="nas-user"
                    checked={userId === user.id}
                    onChange={() => setUserId(user.id)}
                    className="sr-only"
                  />
                  <InitialAvatar name={user.displayName} className="size-8 text-xs" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{user.displayName}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      @{user.username}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>
      </Group>
      <Group title="NAS 群組">
        <TierChoice value={tier} onChange={setTier} />
      </Group>
      <SaveBar
        label="開通"
        busy={busy}
        disabled={!chosen || !data.configured}
        error={data.configured ? undefined : "NAS 連線尚未設定。"}
      />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive={tier === "ADMIN"}
        busy={busy}
        title={`為「${chosen?.displayName ?? ""}」開通 NAS？`}
        description={
          tier === "ADMIN"
            ? "會建立新的 NAS 帳號並加入 administrators：此人將能管理 DSM 並存取所有共享資料夾。"
            : "會建立新的 NAS 帳號並加入 hsulab_members；資料夾權限依 NAS 的群組設定。"
        }
        confirmLabel="開通"
        onConfirm={async () => {
          if (chosen) await onCreate(chosen.id, tier);
          setConfirm(false);
        }}
      />
    </form>
  );
}
