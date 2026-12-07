import { ArrowUpRight, FolderOpen, HardDrive, KeyRound, RefreshCcw } from "lucide-react";
import { useState } from "react";
import { CopyRow, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { TabIntro } from "@ncku-hsulab/ui/tab-intro";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { accountCrumbs } from "@/features/account/crumbs";
import { DocLink } from "@/features/docs/doc-link";
import { getMyNas, nasStatus, type NasAccount } from "./client";
import { PasswordView } from "./password-view";
import { SavedPassword } from "./saved-password";
import { parseSmbPath, smbAddress, visitorDesktopOs } from "./smb";

const BASE = "/account/nas";
type View = { name: "overview" } | { name: "password" };
const parseView = (pathname: string): View =>
  pathname.slice(BASE.length).split("/").filter(Boolean)[0] === "password"
    ? { name: "password" }
    : { name: "overview" };
const viewPath = (view: View) => (view.name === "password" ? `${BASE}/password` : BASE);

/**
 * 個人資料 › NAS 帳號 (a tab of the account section, whose header names it). The account and the
 * normal way in (single sign-on) first; then what mounting folders (SMB) needs: the address and
 * the separate password, which has its own page because it signs in on its own. How to mount is
 * in 說明 › 掛載 NAS 資料夾, behind the ⓘ, not written out here.
 */
export function NasAccountPage() {
  const [resource, reload] = useResource(getMyNas, ["nas", "me"], false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  const skeleton = (
    <>
      <ListSkeleton variant="value" rows={3} />
      <ListSkeleton variant="navigation" caption rows={2} />
    </>
  );
  // Both returns are one PageState, so a placeholder that appeared keeps its minimum and fades.
  if (resource.status !== "ready")
    return (
      <PageState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={skeleton}
      />
    );
  const data = resource.value;
  const account = data.account;
  return (
    <PageState status="ready" skeleton={skeleton}>
      <ViewTransition viewKey={viewPath(view)} depth={view.name === "overview" ? 0 : 1}>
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
                info="請管理員為你開通，開通後會收到通知。"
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
    </PageState>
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
  ACTIVE: { label: "可以使用", tone: "default" },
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
      <TabIntro info={tier.info} />
      <Section
        label="NAS 帳號"
        footer={
          active
            ? "網頁版用 HsuLab 帳號直接登入。"
            : `帳號${nasStatus[account.status]}，暫時無法登入 NAS。`
        }
      >
        <CopyRow icon={HardDrive} label="NAS 帳號" value={account.username} detail={tier.label} />
        <ValueRow
          icon={RefreshCcw}
          label="狀態"
          value={sync[account.status].label}
          tone={sync[account.status].tone}
        />
        <NavigationRow
          icon={ArrowUpRight}
          title="開啟 NAS 網頁版"
          action
          href={dsmUrl}
          external
          tour="nas-account"
        />
      </Section>

      <Section
        caption="在電腦上掛載"
        info={
          <>
            在 Finder 或檔案總管使用 NAS 的資料夾，需要實驗室網路或 VPN。SMB 密碼和 HsuLab
            登入分開。{" "}
            <DocLink topic="nas-mount" variant="info">
              掛載步驟
            </DocLink>
          </>
        }
        footer={
          <>
            存檔前先看哪個資料夾放什麼。<DocLink topic="file-placement">了解更多</DocLink>
          </>
        }
      >
        {smbPath && <ServerAddress smbPath={smbPath} />}
        {account.passwordSetAt && account.status === "ACTIVE" && (
          <SavedPassword userId={account.userId} setAt={account.passwordSetAt} />
        )}
        <NavigationRow
          icon={KeyRound}
          title={account.passwordSetAt ? "更換 SMB 密碼" : "設定 SMB 密碼"}
          value={account.passwordSetAt ? undefined : "尚未設定"}
          tone="warn"
          href={viewPath({ name: "password" })}
          onNavigate={openPassword}
          tour="nas-password"
        />
      </Section>
    </>
  );
}

/** The share's address in the form the visitor's system takes (說明 lists both forms). */
function ServerAddress({ smbPath }: { smbPath: string }) {
  const [os] = useState(visitorDesktopOs);
  const target = parseSmbPath(smbPath);
  const value = target ? smbAddress(os, target) : smbPath;
  return <CopyRow icon={FolderOpen} label="伺服器位址" value={value} />;
}
