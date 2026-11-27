import { ArrowUpRight, ChevronRight, Loader2, Plus } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
} from "@/api/client";
import { InfoTip } from "@/components/info-tip";
import { DataState } from "@/components/page-layout";
import { Breakable } from "@/components/resource-list";
import { SubHeader } from "@/components/settings-page";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { SsoPage } from "@/features/applications/components/sso-settings-panel";
import { useResource } from "@/hooks/use-resource";
import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { errorMessage } from "@/lib/errors";
import { roleText } from "@/lib/roles";
import { nasViewPath } from "./admin-model";
import { FieldHeading, FieldList, FieldRow } from "./admin-rows";
import type { NasOverview } from "./client";

const tierLabel = { MEMBER: "NAS 一般成員", ADMIN: "NAS 管理員" } as const;
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** What is set once for all of NAS: the connection, single sign-on and the group mapping. */
export function NasSettingsView({
  data,
  back,
  goSso,
  reload,
}: {
  data: NasOverview;
  back: () => void;
  goSso: () => void;
  reload: () => void;
}) {
  return (
    <>
      <SubHeader
        back="NAS"
        onBack={back}
        title="NAS 設定"
        info="Portal 只管理自己建立的 NAS 帳號與 NAS 單一登入；既有的 NAS 帳號、群組與資料夾權限不變。"
      />
      <FieldHeading>連線</FieldHeading>
      <FieldList label="連線">
        <FieldRow label="NAS API">
          <StatusText
            label={data.configured ? "已連線" : "尚未設定"}
            tone={data.configured ? "good" : "quiet"}
          />
        </FieldRow>
        <FieldRow
          label={
            <>
              連線帳號
              <InfoTip label="連線帳號">
                Portal 用這個 NAS 帳號建立帳號、調整群組與設定密碼；只在伺服器端使用。
              </InfoTip>
            </>
          }
        >
          <code className="min-w-0 font-mono text-[14px] [overflow-wrap:anywhere]">
            {data.connector ?? "—"}
          </code>
        </FieldRow>
        <FieldRow label="自動同步">
          <span className={data.automaticSync ? undefined : "text-muted-foreground"}>
            {data.automaticSync ? "已啟用" : "未啟用"}
          </span>
        </FieldRow>
      </FieldList>
      <p className="mt-2 text-[13px] text-pretty text-muted-foreground">
        {data.automaticSync
          ? "待啟用帳號完成 email 驗證後，系統依所選權限自動開通 NAS。"
          : "已儲存的 NAS 權限暫不會自動套用。"}
        連線與自動同步由伺服器設定。
      </p>

      <FieldHeading>單一登入</FieldHeading>
      <NasSsoFields data={data} goSso={goSso} reload={reload} />

      <FieldHeading>群組與權限</FieldHeading>
      <FieldList label="群組與權限">
        {data.groups.map((row) => (
          <FieldRow key={row.tier} label={tierLabel[row.tier]}>
            <code className="min-w-0 font-mono text-[14px] [overflow-wrap:anywhere]">
              {row.groups.join(" + ")}
            </code>
            <span className="shrink-0 text-[13px] text-muted-foreground">
              {row.accounts} 個帳號
            </span>
          </FieldRow>
        ))}
      </FieldList>
      <p className="mt-2 text-[13px] text-pretty text-muted-foreground">
        NAS 權限由管理員逐一指派，不跟 Portal 角色連動。Portal
        只加入或移除這兩個群組；共享資料夾權限在 DSM 依群組設定。
      </p>
    </>
  );
}

/** The NAS app: set up once from here; it then appears in the app list for NAS account holders. */
function NasSsoFields({
  data,
  goSso,
  reload,
}: {
  data: NasOverview;
  goSso: () => void;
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
      goSso();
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
    <>
      <FieldList label="單一登入">
        <FieldRow label="DSM">
          <a
            href={data.dsmUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-w-0 items-center gap-1 font-mono text-[14px] [overflow-wrap:anywhere] underline-offset-4 hover:underline"
          >
            <Breakable text={hostOf(data.dsmUrl)} />
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </a>
        </FieldRow>
        {data.app && (
          <>
            <FieldRow label={<label htmlFor="nas-sso-enabled">啟用</label>}>
              <span className="text-muted-foreground">
                {data.app.enabled ? "出現在有 NAS 帳號者的應用列表" : "未啟用"}
              </span>
              <Switch
                id="nas-sso-enabled"
                checked={data.app.enabled}
                disabled={busy}
                onCheckedChange={(enabled) => void toggle(enabled)}
              />
            </FieldRow>
            <FieldRow label="誰能登入">
              <span>{roleText(data.app.roles.map((role) => role.key))}，且已開通 NAS 帳號</span>
            </FieldRow>
            <FieldRow label="SSO 設定">
              <a
                href={nasViewPath({ name: "sso" })}
                onClick={(event) => {
                  if (
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return;
                  event.preventDefault();
                  goSso();
                }}
                className="group -my-2 flex min-h-10 min-w-0 flex-1 items-center justify-between gap-3 rounded-lg underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              >
                <span className="min-w-0 truncate font-mono text-[14px]">{data.clientId}</span>
                <span className="inline-flex shrink-0 items-center text-[13px] text-muted-foreground">
                  設定與憑證
                  <ChevronRight
                    className="size-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </span>
              </a>
            </FieldRow>
          </>
        )}
      </FieldList>
      {!data.app && (
        <Button className="mt-3 rounded-full" disabled={busy} onClick={() => void setUp()}>
          {busy ? <Loader2 className="animate-spin" /> : <Plus />}
          設定 NAS 單一登入
        </Button>
      )}
    </>
  );
}

/** The existing SSO pages, for the NAS app. */
export function NasSso({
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
  if (!app) return <NasMissing text="找不到 NAS 應用" back={back} />;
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

export function NasMissing({ text, back }: { text: string; back: () => void }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <p className="mb-5 font-medium">{text}</p>
      <Button variant="outline" className="rounded-full" onClick={back}>
        回到 NAS
      </Button>
    </div>
  );
}
