import { AppLaunchRow } from "@/components/app-launch-link";
import { ArrowUpRight, HardDrive, RefreshCcw } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { CopyRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { TabIntro } from "@ncku-hsulab/ui/tab-intro";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { getMyNas, nasStatus, type NasAccount } from "./client";
import { PasswordView } from "./password-view";
import { FolderList, FolderPage, PasswordRows } from "./folders";
import { parseSmbPath, visitorDesktopOs } from "./smb";

const BASE = "/account/nas";
type View = { name: "overview" } | { name: "password" } | { name: "folder"; share: string };
export function parseView(pathname: string): View {
  const [page, name] = pathname.slice(BASE.length).split("/").filter(Boolean);
  if (page === "password") return { name: "password" };
  if (page === "folders" && name)
    try {
      return { name: "folder", share: decodeURIComponent(name) };
    } catch {
      // A mistyped address: the account's own page.
    }
  return { name: "overview" };
}
export const viewPath = (view: View) =>
  view.name === "password"
    ? `${BASE}/password`
    : view.name === "folder"
      ? `${BASE}/folders/${encodeURIComponent(view.share)}`
      : BASE;

/**
 * 個人資料 › NAS 帳號 (a tab of the account section, whose header names it). The account and the
 * normal way in (single sign-on) first; then the folders this person can open, each with its own
 * page (its address and the steps); then the separate SMB password, which has its own page too
 * because it signs in on its own.
 */
export function NasAccountPage() {
  const [resource, reload] = useResource(getMyNas, ["nas", "me"], false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  // Kept here, so the next folder opens on the system chosen for the last one.
  const [os, setOs] = useState(visitorDesktopOs);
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
  const home = data.smbPath ? parseSmbPath(data.smbPath) : null;
  const password = {
    href: () => viewPath({ name: "password" }),
    open: () => go({ name: "password" }),
  };
  return (
    <PageState status="ready" skeleton={skeleton}>
      <ViewTransition viewKey={viewPath(view)} depth={view.name === "overview" ? 0 : 1}>
        {view.name === "password" && account && data.configured ? (
          <PasswordView
            account={account}
            onDone={() => {
              reload();
              back({ name: "overview" });
            }}
            onUnknown={reload}
          />
        ) : view.name === "folder" && home && account && account.status !== "ACTIVE" ? (
          <>
            <PageHeader phoneTitle="bar" title={view.share} />
            <EmptyState
              icon={<HardDrive />}
              title={`帳號${nasStatus[account.status]}，暫時不能開啟資料夾`}
            />
          </>
        ) : view.name === "folder" && home && account ? (
          <FolderPage
            account={account}
            home={home}
            target={{ host: home.host, share: view.share }}
            os={os}
            onOs={setOs}
            password={password}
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
                folders={
                  home && account.status === "ACTIVE" ? (
                    <FolderList
                      home={home}
                      folder={{
                        href: (share) => viewPath({ name: "folder", share }),
                        open: (share) => go({ name: "folder", share }),
                      }}
                    />
                  ) : null
                }
                password={password}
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
  folders,
  password,
}: {
  account: NasAccount;
  dsmUrl: string;
  /** Only for an account that can sign in; the line under the account says why not. */
  folders: ReactNode;
  password: ComponentProps<typeof PasswordRows>["password"];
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
        <AppLaunchRow
          icon={ArrowUpRight}
          title="開啟 NAS 網頁版"
          action
          href={dsmUrl}
          tour="nas-account"
        />
      </Section>

      {folders}

      <Section
        caption="SMB 密碼"
        info="在電腦上開啟資料夾時，用 NAS 帳號和這組密碼登入。和 HsuLab 登入分開。"
      >
        <PasswordRows account={account} password={password} />
      </Section>
    </>
  );
}
