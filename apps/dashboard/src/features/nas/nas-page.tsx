import { useIsFetching } from "@tanstack/react-query";
import { HardDrive } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";
import { CopyRow, Section } from "@ncku-hsulab/ui/list";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { getMyNas, nasStatus, type NasAccount } from "./client";
import { PasswordView } from "./password-view";
import { useNasConnect } from "./connect";
import { FolderList, FolderPage, MountAll, PasswordRows } from "./folders";
import { parseSmbPath, visitorDesktopOs } from "./smb";

const BASE = "/nas";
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
/** The header names the page of the URL, also while it loads or cannot open. */
const titleOf = (view: View) =>
  view.name === "password" ? "NAS 密碼" : view.name === "folder" ? view.share : "NAS";
export const viewPath = (view: View) =>
  view.name === "password"
    ? `${BASE}/password`
    : view.name === "folder"
      ? `${BASE}/folders/${encodeURIComponent(view.share)}`
      : BASE;

/**
 * NAS (/nas): the NAS account and its password first, since every way in but the web one needs
 * them; then the folders this person can open, each with its own page (its address and the steps).
 */
export function NasPage() {
  const [resource, reload] = useResource(getMyNas, ["nas", "me"], false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  // Kept here, so the next folder opens on the system chosen for the last one.
  const [os, setOs] = useState(visitorDesktopOs);
  const connect = useNasConnect(
    resource.status === "ready" ? resource.value.connectMachineId : null,
  );
  const refreshing = useIsFetching({ queryKey: ["nas", "me"] }) > 0;
  const header = <PageHeader phoneTitle="bar" title={titleOf(view)} refreshing={refreshing} />;
  const skeleton = (
    <>
      <ListSkeleton variant="value" rows={3} />
      <ListSkeleton variant="navigation" caption rows={2} />
    </>
  );
  // Both returns are one PageState, so a placeholder that appeared keeps its minimum and fades.
  if (resource.status !== "ready")
    return (
      <>
        {header}
        <PageState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
          skeleton={skeleton}
        />
      </>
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
            connect={connect}
            password={password}
          />
        ) : (
          <>
            {header}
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
                folders={
                  home && account.status === "ACTIVE" ? (
                    <>
                      <MountAll connect={connect} os={os} />
                      <FolderList
                        home={home}
                        folder={{
                          href: (share) => viewPath({ name: "folder", share }),
                          open: (share) => go({ name: "folder", share }),
                        }}
                      />
                    </>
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

const tiers = { MEMBER: "實驗室成員", ADMIN: "NAS 管理員" } as const;

function Overview({
  account,
  folders,
  password,
}: {
  account: NasAccount;
  /** Only for an account that can sign in; the line under the account says why not. */
  folders: ReactNode;
  password: ComponentProps<typeof PasswordRows>["password"];
}) {
  const active = account.status === "ACTIVE";
  return (
    <>
      <Section
        caption="登入資料"
        info="NAS 網頁版用 HsuLab 帳號登入。"
        footer={
          active
            ? "用來在電腦上開啟資料夾，以及登入不支援單一登入的 Synology App。"
            : `帳號${nasStatus[account.status]}，暫時無法登入 NAS。`
        }
        tour="nas-account"
      >
        <CopyRow
          icon={HardDrive}
          label="NAS 帳號"
          value={account.username}
          detail={tiers[account.tier]}
        />
        <PasswordRows account={account} password={password} />
      </Section>
      {folders}
    </>
  );
}
