import {
  CircleCheck,
  CloudOff,
  Folder,
  FolderOpen,
  HardDrive,
  House,
  KeyRound,
  Laptop,
  Network,
  RefreshCcw,
  ShieldCheck,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { ActionRow, CopyRow, NavigationRow, Row, Section } from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/loading";
import { EmptyState, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { ListSkeleton, RowSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Terminal } from "@/features/connect/lib/ui";
import { DocLink } from "@/features/docs/doc-link";
import { useResource } from "@/hooks/use-resource";
import { getMyNasFolders, type NasAccount, type NasFolder } from "./client";
import { smbSetup, type Missing, type NasConnect } from "./connect";
import { SavedPassword } from "./saved-password";
import { smbUrl, uncPath, visitorHandheld, type DesktopOs, type SmbTarget } from "./smb";

/** Under ["nas", "me"], so the section's refresh spinner covers it. */
const useFolders = () => useResource(getMyNasFolders, ["nas", "me", "folders"]);
const HOME_TEXT = "你的個人資料夾";
/** What DSM and its packages make for themselves: rarely wanted, so listed last and folded. */
const PACKAGE_FOLDERS = new Set([
  "docker",
  "music",
  "netbackup",
  "photo",
  "surveillance",
  "video",
  "web",
  "web_packages",
]);
const isPackageFolder = ({ name }: Pick<NasFolder, "name">) =>
  PACKAGE_FOLDERS.has(name.toLowerCase());

type Open<T extends unknown[] = []> = { href: (...args: T) => string; open: (...args: T) => void };

/**
 * The folders this person can open, read from the NAS. Their own home is known without asking,
 * so it shows while the rest loads and when the NAS does not answer.
 */
export function FolderList({ home, folder }: { home: SmbTarget; folder: Open<[share: string]> }) {
  const [resource, reload] = useFolders();
  const shared =
    resource.status === "ready"
      ? // A name that has no safe address could not be opened from here.
        resource.value.filter(
          ({ name }) => name !== home.share && smbUrl({ host: home.host, share: name }),
        )
      : [];
  const [unfolded, setUnfolded] = useState(false);
  const lab = shared.filter((item) => !isPackageFolder(item));
  const system = shared.filter(isPackageFolder);
  const row = (name: string) => ({
    title: name,
    href: folder.href(name),
    onNavigate: () => folder.open(name),
  });
  return (
    <Section
      caption="資料夾"
      tour="nas-folders"
      info="權限變更約一分鐘後更新。少了需要的資料夾，請聯絡管理員。"
      footer={
        <>
          {resource.status === "ready" && shared.length === 0
            ? "沒有其他能開啟的資料夾。"
            : "存檔前先看各資料夾的用途。"}
          <DocLink topic="file-placement">了解更多</DocLink>
        </>
      }
    >
      <NavigationRow icon={House} subtitle={HOME_TEXT} {...row(home.share)} />
      <PageState
        status={resource.status}
        message={resource.status === "error" ? `讀不到其他資料夾。${resource.message}` : undefined}
        onRetry={reload}
        skeleton={[0, 1].map((index) => (
          <RowSkeleton key={index} index={index} leading="icon" detail chevron />
        ))}
      >
        {[...lab, ...(unfolded ? system : [])].map((item) => (
          <NavigationRow
            key={item.name}
            icon={Folder}
            subtitle={item.description || undefined}
            value={item.access === "READ_ONLY" ? "唯讀" : undefined}
            {...row(item.name)}
          />
        ))}
        {system.length > 0 && (
          <ActionRow
            label={unfolded ? "收合系統資料夾" : `顯示系統資料夾（${system.length} 個）`}
            onClick={() => setUnfolded(!unfolded)}
          />
        )}
      </PageState>
    </Section>
  );
}

/** The NAS password: shown when its encrypted copy opens here, and set or changed on its own page. */
export function PasswordRows({ account, password }: { account: NasAccount; password: Open }) {
  return (
    <>
      {account.passwordSetAt && account.status === "ACTIVE" && (
        <SavedPassword userId={account.userId} setAt={account.passwordSetAt} />
      )}
      <NavigationRow
        icon={account.passwordSetAt ? RefreshCcw : KeyRound}
        title={account.passwordSetAt ? "更換密碼" : "設定 NAS 密碼"}
        value={account.passwordSetAt ? undefined : "尚未設定"}
        tone="warn"
        href={password.href()}
        onNavigate={password.open}
        tour="nas-password"
      />
    </>
  );
}

const systems = [
  { value: "macos", label: "macOS" },
  { value: "windows", label: "Windows" },
  { value: "linux", label: "Linux" },
] as const;

const guides: Record<
  DesktopOs,
  { open: string; openInfo?: string; signIn: string; done: string; doneDetail: string }
> = {
  macos: {
    open: "或在 Finder 按 ⌘K，貼上位址。",
    signIn: "選「註冊使用者」，輸入這組帳號和密碼。",
    done: "資料夾會在 Finder 打開",
    doneDetail: "勾選存進鑰匙圈，下次不用再輸入。",
  },
  windows: {
    open: "貼到檔案總管的網址列，按 Enter。",
    openInfo:
      "想固定成磁碟機：在「本機」按右鍵，選「連線網路磁碟機」，貼上同一個位址，勾選「登入時重新連線」。",
    signIn: "Windows 詢問時，輸入這組帳號和密碼。",
    done: "資料夾會在檔案總管打開",
    doneDetail: "勾選「記住我的認證」，下次不用再輸入。",
  },
  linux: {
    open: "在檔案管理員按 Ctrl+L，貼上位址，按 Enter。",
    openInfo: "打不開時，先安裝 SMB 支援：GNOME 用 gvfs 的 SMB 套件，KDE 用 kio-extras。",
    signIn: "詢問時選擇以使用者身分登入，輸入這組帳號和密碼。",
    done: "資料夾會在檔案管理員打開",
    doneDetail: "選擇記住密碼，下次不用再輸入。",
  },
};

type GuideProps = {
  account: NasAccount;
  target: SmbTarget;
  os: DesktopOs;
  onOs: (os: DesktopOs) => void;
  password: Open;
  connect: NasConnect;
};

/** NAS › one folder: how to open it on the visitor's system, through Connect where that works. */
export function FolderPage({ home, ...guide }: GuideProps & { home: SmbTarget }) {
  const { share } = guide.target;
  const [resource, reload] = useFolders();
  const isHome = share === home.share;
  const folder: Pick<NasFolder, "description" | "access"> | undefined = isHome
    ? { description: HOME_TEXT, access: "READ_WRITE" }
    : resource.status === "ready"
      ? resource.value.find(({ name }) => name === share)
      : undefined;
  const status = isHome ? "ready" : resource.status;
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        title={share}
        subtitle={
          folder &&
          [folder.access === "READ_ONLY" && "唯讀", folder.description].filter(Boolean).join(" · ")
        }
      />
      <PageState
        status={status}
        message={!isHome && resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="value" caption rows={2} groups={2} />}
      >
        {folder && smbUrl(guide.target) ? (
          <Guide {...guide} />
        ) : (
          <EmptyState
            icon={<Folder />}
            title="你不能開啟這個資料夾"
            info="需要使用時，請聯絡管理員。"
          />
        )}
      </PageState>
    </>
  );
}

/** The one thing to do before Connect reaches the NAS from a computer of theirs. */
function MissingRow({ missing }: { missing: Missing }) {
  return missing.step === "computer" ? (
    <NavigationRow
      icon={Laptop}
      title="加入這台電腦"
      subtitle="加入 Connect 後就能連到 NAS"
      href="/connect/add"
    />
  ) : (
    <NavigationRow
      icon={ShieldCheck}
      title="確認電腦的連線"
      subtitle={`${missing.computer} 還不能連線`}
      href={`/connect/m/${missing.computer}`}
    />
  );
}

/** One command mounts the folders and connects them again at login. */
function Mount({
  connect,
  share,
  caption,
}: {
  connect: Extract<NasConnect, { status: "ready" }>;
  share?: string;
  caption: string;
}) {
  const command = smbSetup(connect.name, share);
  return (
    <Section
      caption={caption}
      info="指令會詢問 NAS 密碼，之後登入電腦時自動連線。"
      footer={
        <>
          {!connect.missing && "在已加入 Connect 的電腦執行。"}
          <DocLink topic="nas-mount">了解更多</DocLink>
        </>
      }
    >
      {connect.missing && <MissingRow missing={connect.missing} />}
      <Terminal lines={[command]} copy={command} />
    </Section>
  );
}

/** On NAS itself: the same command for every folder. Only where it runs. */
export function MountAll({ connect, os }: { connect: NasConnect; os: DesktopOs }) {
  const [handheld] = useState(visitorHandheld);
  if (os === "windows" || handheld) return null;
  if (connect.status === "loading") return <ListSkeleton variant="value" caption rows={1} />;
  if (connect.status !== "ready") return null;
  return <Mount connect={connect} caption="掛載到電腦" />;
}

const VpnRow = () => (
  <DocLink topic="warp-setup" variant="row">
    安裝 VPN
  </DocLink>
);

function Guide({ account, target, os, onOs, password, connect }: GuideProps) {
  const [handheld] = useState(visitorHandheld);
  const lan = { url: smbUrl(target)!, unc: uncPath(target)! };
  const guide = guides[os];
  const signIn = (
    <>
      <CopyRow icon={HardDrive} label="NAS 帳號" value={account.username} />
      <PasswordRows account={account} password={password} />
    </>
  );
  const signInInfo = "用 NAS 帳號和 NAS 密碼登入。";
  const more = (
    <Section label="說明">
      <DocLink topic="nas-mount" variant="row">
        掛載 NAS 資料夾
      </DocLink>
    </Section>
  );
  const url =
    connect.status === "ready" ? smbUrl({ host: connect.host, share: target.share }) : null;
  const finder = (href: string) => (
    <Row
      icon={FolderOpen}
      label="在 Finder 開啟"
      trailing={
        <Button asChild size="sm" className="rounded-full">
          {/* A plain link: the browser hands smb:// to Finder; no new tab to leave behind. */}
          <a href={href} aria-label={`在 Finder 開啟 ${target.share}`}>
            開啟
          </a>
        </Button>
      }
    />
  );
  const loading = <ListSkeleton variant="value" caption rows={2} groups={2} />;

  if (handheld)
    return connect.status === "loading" ? (
      loading
    ) : (
      <>
        {url && (
          <Section caption="電腦" footer="用電腦開啟這一頁，會列出步驟。">
            <CopyRow label="macOS、Linux" value={url} />
          </Section>
        )}
        <Section
          caption="實驗室網路或 VPN"
          footer={url ? undefined : "用電腦開啟這一頁，會列出步驟。"}
        >
          <CopyRow label={url ? "手機和平板" : "macOS、Linux"} value={lan.url} />
          <CopyRow label="Windows" value={lan.unc} />
          <VpnRow />
        </Section>
        <Section
          caption="登入"
          info={signInInfo}
          footer={
            handheld === "ios" &&
            "iPhone 和 iPad 可用「檔案」App：點 ⋯ ›「連接伺服器」，貼上 smb:// 位址。"
          }
        >
          {signIn}
        </Section>
        {more}
      </>
    );

  const systemPicker = (
    <Segmented
      label="電腦系統"
      value={os}
      options={systems}
      onChange={onOs}
      stretch
      className="mb-6"
    />
  );
  // Windows does not find the NAS by its Connect name, and the command is not ready there.
  if (os !== "windows" && connect.status === "loading")
    return (
      <>
        {systemPicker}
        {loading}
      </>
    );
  if (os !== "windows" && connect.status === "ready" && url)
    return (
      <>
        {systemPicker}
        <Mount connect={connect} share={target.share} caption="用 Connect 掛載" />
        <Section
          caption="直接開啟"
          info={os === "linux" ? "需要 systemd-resolved 才找得到這個名稱。" : undefined}
          footer={guide.open}
        >
          {os === "macos" && finder(url)}
          <CopyRow label="位址" value={url} />
        </Section>
        <Section caption="登入" info={signInInfo} footer={guide.signIn}>
          {signIn}
        </Section>
        <Section caption="實驗室網路或 VPN" footer="沒有使用 Connect 時，用這個位址開啟。">
          <CopyRow label="位址" value={lan.url} />
          <VpnRow />
        </Section>
        {more}
      </>
    );
  return (
    <>
      {systemPicker}
      <Section label="網路">
        {os !== "windows" && connect.status === "error" && (
          <ActionRow
            icon={CloudOff}
            label="HsuLab Connect 暫時無法連線"
            detail="按一下重試"
            onClick={connect.retry}
          />
        )}
        <Row
          icon={Network}
          label="先連上實驗室網路或 VPN"
          detail={
            os === "windows" && connect.status !== "off"
              ? "Windows 目前用這個方式開啟 NAS。"
              : "其他網路連不到這個位址。"
          }
        />
        <VpnRow />
      </Section>
      <Section caption="1. 開啟" info={guide.openInfo} footer={guide.open}>
        {os === "macos" && finder(lan.url)}
        <CopyRow label="位址" value={os === "windows" ? lan.unc : lan.url} />
      </Section>
      <Section caption="2. 登入" info={signInInfo} footer={guide.signIn}>
        {signIn}
      </Section>
      <Section caption="3. 完成">
        <Row icon={CircleCheck} label={guide.done} detail={guide.doneDetail} detailLines={2} />
      </Section>
      {more}
    </>
  );
}
