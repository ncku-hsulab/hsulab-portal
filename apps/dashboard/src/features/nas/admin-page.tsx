import { DEFAULT_CATEGORY } from "@/lib/application-category";
import {
  ArrowRight,
  ArrowUpRight,
  HardDrive,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  UserRound,
  UsersRound,
  Plug,
} from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
} from "@/api/client";
import { InfoTip } from "@/components/info-tip";
import { DataState, Notice, PageHeader, RefreshButton } from "@/components/page-layout";
import {
  Breakable,
  Chip,
  LinkRow,
  ResourceList,
  type ResourceChip,
} from "@/components/resource-list";
import { Group, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { SsoPage } from "@/features/applications/components/sso-settings-panel";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { useNestedPages } from "@/lib/nested-pages";
import { roleText } from "@/lib/roles";
import { getNasOverview, nasStatus, type NasAccount, type NasOverview } from "./client";

const BASE = "/admin/nas";
type View = { name: "overview" } | { name: "sso" } | { name: "sso-edit" };

function parseView(pathname: string): View {
  const parts = pathname.slice(BASE.length).split("/").filter(Boolean);
  if (parts[0] === "sso") return parts[1] === "edit" ? { name: "sso-edit" } : { name: "sso" };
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
  }
}
const depth = (view: View) => (view.name === "overview" ? 0 : view.name === "sso-edit" ? 2 : 1);
function parentOf(view: View): View {
  if (view.name === "sso-edit") return { name: "sso" };
  return { name: "overview" };
}

const tierLabel = { MEMBER: "NAS 一般成員", ADMIN: "NAS 管理員" } as const;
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
        description="NAS 權限請在「帳號與角色 → NAS 存取」設定；此處顯示同步結果。"
        title={
          <>
            NAS
            <InfoTip label="NAS" className="ml-1.5 -translate-y-0.5">
              Portal 只管理自己建立的 NAS 帳號與 NAS 單一登入；既有的 NAS
              帳號、群組與資料夾權限不變。
            </InfoTip>
          </>
        }
        actions={<RefreshButton onClick={reload} />}
      />
      {!data.configured && (
        <Notice tone="warning" className="mb-6">
          NAS 連線尚未設定，目前只能查看。
        </Notice>
      )}
      <Notice tone={data.automaticSync ? "info" : "warning"} className="mb-6">
        {data.automaticSync
          ? "自動同步已啟用。待啟用帳號完成 email 驗證後，系統依所選權限自動開通 NAS。"
          : "自動同步尚未啟用，已儲存的 NAS 權限暫不會自動套用。"}
        <a href="/admin/users" className="ml-1 underline underline-offset-4">
          前往帳號與角色
        </a>
      </Notice>
      <SsoCard data={data} go={go} reload={reload} />
      <GroupMap data={data} />
      <Group title={`NAS 帳號 · ${data.items.length}`}>
        {data.items.length ? (
          <ResourceList
            label="NAS 帳號"
            onOpen={(href) => window.location.assign(href)}
            items={data.items.map((item) => ({
              href: `/admin/users/u/${encodeURIComponent(item.userId)}/nas`,
              icon: item.tier === "ADMIN" ? ShieldCheck : UserRound,
              title: item.displayName,
              address: item.username,
              detail: `Portal @${item.portalUsername}${item.status === "ERROR" ? " · 同步失敗，請確認連線與帳號狀態" : ""}`,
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
          category: DEFAULT_CATEGORY,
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
                {row.groups.join(" + ")}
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
