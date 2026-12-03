import { ArrowUpRight, HardDrive, KeyRound, RefreshCcw } from "lucide-react";
import { InsetGroup, Row } from "@/components/inset-group";
import { DataState, EmptyState } from "@/components/page-layout";
import { Group } from "@/components/settings-page";
import { TabIntro } from "@/components/tab-intro";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
import { accountCrumbs } from "@/features/account/crumbs";
import { getMyNas, nasStatus, type NasAccount } from "./client";
import { ConnectGuide } from "./connect-guide";
import { CopyButton } from "./copy-button";
import { PasswordView } from "./password-view";
import { SavedPassword } from "./saved-password";

const BASE = "/account/nas";
type View = { name: "overview" } | { name: "password" };
const parseView = (pathname: string): View =>
  pathname.slice(BASE.length).split("/").filter(Boolean)[0] === "password"
    ? { name: "password" }
    : { name: "overview" };
const viewPath = (view: View) => (view.name === "password" ? `${BASE}/password` : BASE);

/**
 * 個人資料 › NAS 帳號 (a tab of the account section, whose header names it). A hero shows the account and the normal way in (single sign-on); mounting
 * folders (SMB) and its separate password follow, and the password has its own page because
 * it signs in on its own.
 */
export function NasAccountPage() {
  const [resource, reload] = useResource(getMyNas, ["nas", "me"], false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  if (resource.status !== "ready")
    return (
      <DataState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
      />
    );
  const data = resource.value;
  const account = data.account;
  return (
    <ViewTransition
      viewKey={viewPath(view)}
      depth={view.name === "overview" ? 0 : 1}
      className="max-w-3xl"
    >
      {view.name === "password" && account && data.configured ? (
        <PasswordView
          account={account}
          crumbs={accountCrumbs(
            { label: "NAS 帳號", href: BASE, onNavigate: () => back({ name: "overview" }) },
            { label: "SMB 密碼", href: viewPath(view) },
          )}
          onDone={() => {
            reload();
            back({ name: "overview" });
          }}
          onUnknown={reload}
        />
      ) : (
        <>
          {!data.configured ? (
            <EmptyState icon={<HardDrive />} title="NAS 帳號服務尚未啟用" />
          ) : !account ? (
            <EmptyState
              icon={<HardDrive />}
              title="還沒有 NAS 帳號"
              description="請管理員為你開通，開通後會收到通知。"
            />
          ) : (
            <Overview
              account={account}
              dsmUrl={data.dsmUrl}
              smbPath={data.smbPath}
              openPassword={() => go({ name: "password" })}
            />
          )}
        </>
      )}
    </ViewTransition>
  );
}

const tiers = {
  MEMBER: {
    label: "實驗室成員",
    info: "在 NAS 上屬於 hsulab_members 群組：可以使用個人的 home 與共享資料夾，實際權限由管理員在 NAS 設定。",
  },
  ADMIN: {
    label: "NAS 管理員",
    info: "在 NAS 上屬於 administrators 群組：可以管理 DSM 與所有共享資料夾。",
  },
} as const;

const sync = {
  ACTIVE: { label: "可以使用", tone: "good" },
  APPLYING: { label: "同步中", tone: "default" },
  DISABLED: { label: "已停用", tone: "muted" },
  ERROR: { label: "同步沒完成", tone: "bad" },
} as const;

function Overview({
  account,
  dsmUrl,
  smbPath,
  openPassword,
}: {
  account: NasAccount;
  dsmUrl: string;
  smbPath: string | null;
  openPassword: () => void;
}) {
  const active = account.status === "ACTIVE";
  const tier = tiers[account.tier];
  return (
    <>
      <TabIntro>{tier.info}</TabIntro>
      <InsetGroup
        label="NAS 帳號"
        footnote={
          active
            ? "網頁版用 HsuLab 帳號直接登入。"
            : `帳號${nasStatus[account.status]}，暫時無法登入 NAS。`
        }
      >
        <Row
          icon={HardDrive}
          label={<span className="font-mono">{account.username}</span>}
          detail={tier.label}
          trailing={<CopyButton value={account.username} label="NAS 帳號" />}
        />
        <Row
          icon={RefreshCcw}
          label="狀態"
          value={sync[account.status].label}
          tone={sync[account.status].tone}
        />
        <Row
          icon={ArrowUpRight}
          label="開啟 NAS 網頁版"
          action
          href={dsmUrl}
          external
          tour="nas-account"
        />
      </InsetGroup>

      {smbPath && (
        <Group
          title="在電腦上掛載"
          info="在 Finder 或檔案總管裡使用 NAS 的資料夾（SMB）。需要連上實驗室網路或 VPN，並使用 NAS 帳號與 SMB 密碼。"
        >
          <ConnectGuide smbPath={smbPath} username={account.username} />
        </Group>
      )}

      <InsetGroup
        caption="SMB 密碼"
        info="只用於掛載資料夾，和 HsuLab 登入分開。設定後可用 Passkey 加密保存，之後在這裡再次查看。"
      >
        {account.passwordSetAt && account.status === "ACTIVE" && (
          <li>
            <SavedPassword userId={account.userId} setAt={account.passwordSetAt} />
          </li>
        )}
        <Row
          icon={KeyRound}
          label={account.passwordSetAt ? "更換 SMB 密碼" : "設定 SMB 密碼"}
          value={account.passwordSetAt ? undefined : "尚未設定"}
          tone="warn"
          href={viewPath({ name: "password" })}
          onNavigate={openPassword}
          tour="nas-password"
        />
      </InsetGroup>
    </>
  );
}
