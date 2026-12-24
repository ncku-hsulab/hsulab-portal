import { AppLaunchRow } from "@/components/app-launch-link";
import { useContentSwap } from "@ncku-hsulab/ui/loading";
import { ArrowUpRight, KeyRound, Plus, Power, RefreshCw, Server } from "lucide-react";
import { Settings2, ShieldCheck, UsersRound } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import {
  createApplication,
  disableApplication,
  enableApplication,
  getAdminApps,
} from "@/api/client";
import { ActionRow, NavigationRow, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Button } from "@ncku-hsulab/ui/button";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { SsoPage } from "@/features/applications/components/sso-settings-panel";
import { useResource } from "@/hooks/use-resource";
import { DEFAULT_CATEGORY } from "@/lib/application-category";
import { errorMessage } from "@/lib/errors";
import { roleText } from "@/lib/roles";
import { nasViewPath } from "./admin-model";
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
  goSso,
  reload,
}: {
  data: NasOverview;
  goSso: () => void;
  reload: () => void;
}) {
  return (
    <>
      <Section
        caption="連線"
        info="Portal 用連線帳號建立 NAS 帳號、調整群組與設定密碼。連線在伺服器設定。"
        footer={
          data.automaticSync
            ? "待啟用帳號驗證 Email 後，自動開通 NAS。"
            : "自動同步未啟用，已儲存的 NAS 權限不會套用。"
        }
      >
        <ValueRow
          icon={Server}
          label="NAS API"
          value={data.configured ? "已連線" : "尚未設定"}
          tone={data.configured ? "default" : "muted"}
        />
        <ValueRow icon={KeyRound} label="連線帳號" value={data.connector ?? "—"} mono />
        <ValueRow
          icon={RefreshCw}
          label="自動同步"
          value={data.automaticSync ? "已啟用" : "未啟用"}
          tone={data.automaticSync ? "default" : "muted"}
        />
      </Section>
      <NasSsoGroup data={data} goSso={goSso} reload={reload} />
      <Section caption="群組" footer="資料夾權限在 DSM 依這兩個群組設定。">
        {data.groups.map((row) => (
          <ValueRow
            key={row.tier}
            icon={row.tier === "ADMIN" ? ShieldCheck : UsersRound}
            label={tierLabel[row.tier]}
            detail={<span className="font-mono">{row.groups.join(" + ")}</span>}
            value={`${row.accounts} 個帳號`}
          />
        ))}
      </Section>
    </>
  );
}

/** The NAS app: set up once from here; it then appears in the app list for NAS account holders. */
function NasSsoGroup({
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
        toast.error(errorMessage(failure, "暫時無法建立 NAS 單一登入，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(enabled: boolean) {
    if (!data.app) return;
    setBusy(true);
    try {
      await (enabled ? enableApplication(data.app.id) : disableApplication(data.app.id));
      toast.success(enabled ? "有 NAS 帳號的人可以在「應用」頁看到 NAS" : "已停用 NAS 單一登入");
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法更新，請稍後再試。"));
    } finally {
      reload();
      setBusy(false);
    }
  }
  return (
    <Section
      caption="單一登入"
      info={data.app ? "啟用後，NAS 會列在有 NAS 帳號者的「應用」頁。" : undefined}
    >
      <AppLaunchRow
        icon={ArrowUpRight}
        title="DSM"
        value={hostOf(data.dsmUrl)}
        href={data.dsmUrl}
      />
      {data.app ? (
        <>
          <ToggleRow
            icon={Power}
            label="啟用"
            checked={data.app.enabled}
            busy={busy}
            onChange={(enabled) => void toggle(enabled)}
          />
          <ValueRow
            icon={UsersRound}
            label="誰能登入"
            value={roleText(data.app.roles.map((role) => role.key))}
          />
          <NavigationRow
            icon={Settings2}
            title="設定與憑證"
            value={data.clientId}
            mono
            href={nasViewPath({ name: "sso" })}
            onNavigate={goSso}
          />
        </>
      ) : (
        <ActionRow icon={Plus} label="設定 NAS 單一登入" busy={busy} onClick={() => void setUp()} />
      )}
    </Section>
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
  const swap = useContentSwap(apps.status === "loading");
  if (apps.status !== "ready" || swap.hold)
    return (
      <PageState
        status={swap.hold ? "loading" : apps.status}
        message={apps.status === "error" ? apps.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="value" rows={3} />}
      />
    );
  const app = apps.value.find((item) => item.id === appId);
  if (!app) return <NasMissing text="找不到 NAS 應用" back={back} />;
  return (
    <div className={swap.fade}>
      <SsoPage
        app={{ ...app, name: "NAS" }}
        editing={editing}
        back={back}
        goEdit={goEdit}
        onChange={onChange}
        onBusyChange={onBusyChange}
      />
    </div>
  );
}

export function NasMissing({ text, back }: { text: string; back: () => void }) {
  return (
    <EmptyState
      title={text}
      action={
        <Button variant="outline" className="rounded-full" onClick={back}>
          回到 NAS
        </Button>
      }
    />
  );
}
