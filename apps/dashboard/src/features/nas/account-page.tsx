import { ArrowUpRight, KeyRound } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { Chip, LinkRow } from "@/components/resource-list";
import { Group } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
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
 * My NAS account. Single sign-on is the normal way in; the NAS password is only for SMB
 * (mounting folders), and it lives on its own page because it signs in on its own.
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
          <PageHeader
            title={
              <>
                NAS 帳號
                <InfoTip label="NAS 帳號" className="ml-1.5 -translate-y-0.5">
                  實驗室的儲存空間。共享資料夾的權限依 NAS 群組，由管理員設定。
                </InfoTip>
              </>
            }
          />
          {!data.configured ? (
            <Notice tone="warning">NAS 帳號服務尚未啟用。</Notice>
          ) : !account ? (
            <Notice>還沒有 NAS 帳號，請管理員開通。</Notice>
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
      <section
        aria-label="NAS 帳號"
        data-tour="nas-account"
        className="mb-6 rounded-3xl bg-card p-5 ring-1 ring-border/70"
      >
        <div className="flex flex-wrap gap-1.5">
          <Chip label={nasStatus[account.status]} tone={active ? "good" : "warn"} />
          <Chip label={account.tier === "ADMIN" ? "NAS 管理員" : "NAS 成員"} tone="info" />
        </div>
        <p className="mt-4 text-[12px] text-muted-foreground">NAS 帳號</p>
        <p className="mt-1 font-mono text-[18px] font-semibold [overflow-wrap:anywhere] select-all">
          {account.username}
        </p>
        <Button asChild className="mt-5 h-11 w-full rounded-full sm:w-auto sm:px-6">
          <a href={dsmUrl} target="_blank" rel="noopener noreferrer">
            用 HsuLab 帳號開啟 NAS
            <ArrowUpRight />
          </a>
        </Button>
        <p className="mt-2.5 text-[13px] text-muted-foreground">通常這樣就夠了，不需要另設密碼。</p>
      </section>

      {!active && (
        <Notice tone="warning" className="mb-6">
          帳號{nasStatus[account.status]}，請聯絡管理員。
        </Notice>
      )}

      <Group
        title="SMB 連線（選用）"
        info="要在電腦上掛載資料夾時才需要。SMB 不支援單一登入，需連上實驗室網路或 VPN，並使用下方的使用者名稱與 SMB 密碼。"
      >
        {smbPath ? (
          <ConnectGuide smbPath={smbPath} username={account.username}>
            <PasswordRows account={account} openPassword={openPassword} />
          </ConnectGuide>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
            <PasswordRows account={account} openPassword={openPassword} />
          </div>
        )}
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
