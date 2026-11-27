import { KeyRound } from "lucide-react";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { LinkRow } from "@/components/resource-list";
import { Group } from "@/components/settings-page";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
import { NasHero, NasHeroEmpty } from "./account-hero";
import { getMyNas, nasStatus, type NasAccount } from "./client";
import { ConnectGuide } from "./connect-guide";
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
 * My NAS account. A hero shows the account and the normal way in (single sign-on); mounting
 * folders (SMB) and its separate password follow, and the password has its own page because
 * it signs in on its own.
 */
export function NasAccountPage() {
  const [resource, reload] = useResource(getMyNas, ["nas", "me"], false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  if (resource.status !== "ready")
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader title="NAS 帳號" />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      </div>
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
          back={() => back({ name: "overview" })}
          onDone={() => {
            reload();
            back({ name: "overview" });
          }}
          onUnknown={reload}
        />
      ) : (
        <>
          {/* The hero names the page; the heading stays for screen readers and the outline. */}
          <h1 className="sr-only">NAS 帳號</h1>
          {!data.configured ? (
            <NasHeroEmpty title="NAS 帳號服務尚未啟用" text="啟用後，這裡會顯示你的 NAS 帳號。" />
          ) : !account ? (
            <NasHeroEmpty title="還沒有 NAS 帳號" text="請管理員為你開通，開通後會收到通知。" />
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
  return (
    <>
      <NasHero account={account} dsmUrl={dsmUrl} />

      {!active && (
        <Notice tone="warning" className="mb-8">
          帳號{nasStatus[account.status]}，暫時無法登入 NAS。需要協助請聯絡管理員。
        </Notice>
      )}

      {smbPath && (
        <Group
          title="在電腦上掛載"
          info="在 Finder 或檔案總管裡使用 NAS 的資料夾（SMB）。需要連上實驗室網路或 VPN，並使用 NAS 帳號與 SMB 密碼。"
        >
          <ConnectGuide smbPath={smbPath} username={account.username} />
        </Group>
      )}

      <Group
        title="SMB 密碼"
        info="只用於掛載資料夾，和 HsuLab 登入分開。設定後可用 Passkey 加密保存，之後在這裡再次查看。"
      >
        <div className="overflow-hidden rounded-2xl bg-card">
          <PasswordRows account={account} openPassword={openPassword} />
        </div>
      </Group>
    </>
  );
}

function PasswordRows({
  account,
  openPassword,
}: {
  account: NasAccount;
  openPassword: () => void;
}) {
  return (
    <>
      {account.passwordSetAt && account.status === "ACTIVE" && (
        <SavedPassword userId={account.userId} setAt={account.passwordSetAt} />
      )}
      <LinkRow
        href={viewPath({ name: "password" })}
        icon={KeyRound}
        title={account.passwordSetAt ? "更換 SMB 密碼" : "設定 SMB 密碼"}
        tour="nas-password"
        summary={account.passwordSetAt ? undefined : "尚未設定，掛載前需要先設定"}
        onOpen={openPassword}
      />
    </>
  );
}
