import {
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
  { open: string; openInfo?: string; signIn: string; doneDetail: string }
> = {
  macos: {
    open: "在 Finder 按 ⌘K，貼上位址。",
    signIn: "選「註冊使用者」，輸入這組帳號和密碼。",
    doneDetail: "勾選存進鑰匙圈，下次不用再輸入。",
  },
  windows: {
    open: "貼到檔案總管的網址列，按 Enter。",
    openInfo:
      "想固定成磁碟機：在「本機」按右鍵，選「連線網路磁碟機」，貼上同一個位址，勾選「登入時重新連線」。",
    signIn: "Windows 詢問時，輸入這組帳號和密碼。",
    doneDetail: "勾選「記住我的認證」，下次不用再輸入。",
  },
  linux: {
    open: "在檔案管理員按 Ctrl+L，貼上位址，按 Enter。",
    openInfo: "打不開時，先安裝 SMB 支援：GNOME 用 gvfs 的 SMB 套件，KDE 用 kio-extras。",
    signIn: "詢問時選擇以使用者身分登入，輸入這組帳號和密碼。",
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
  os,
  caption,
}: {
  connect: Extract<NasConnect, { status: "ready" }>;
  share?: string;
  os: DesktopOs;
  caption: string;
}) {
  const command = smbSetup(connect.name, share, os);
  return (
    <Section
      caption={caption}
      info="指令會詢問 NAS 密碼，之後登入電腦時自動連線。"
      footer={
        <>
          {os === "windows" ? "在 PowerShell 執行。" : "在終端機執行。"}
          <DocLink topic="nas-mount">了解更多</DocLink>
        </>
      }
    >
      {!share && connect.missing && <MissingRow missing={connect.missing} />}
      <Terminal key={command} lines={[command]} copy={command} />
    </Section>
  );
}

/** On NAS itself: the same command for every folder. Only where it runs. */
export function MountAll({ connect, os }: { connect: NasConnect; os: DesktopOs }) {
  const [handheld] = useState(visitorHandheld);
  if (handheld) return null;
  if (connect.status === "loading") return <ListSkeleton variant="value" caption rows={1} />;
  if (connect.status !== "ready") return null;
  return <Mount connect={connect} os={os} caption="掛載到電腦" />;
}

const methods = [
  { value: "connect", label: "HsuLab Connect" },
  { value: "lan", label: "實驗室網路或 VPN" },
] as const;

function Guide({ account, target, os, onOs, password, connect }: GuideProps) {
  const [handheld] = useState(visitorHandheld);
  const [method, setMethod] = useState<"connect" | "lan">(handheld ? "lan" : "connect");
  if (connect.status === "loading")
    return <ListSkeleton variant="value" caption rows={2} groups={2} />;

  const mesh = connect.status === "ready" && method === "connect" ? connect : null;
  const { share } = target;
  const url = smbUrl({ host: mesh ? mesh.host : target.host, share })!;
  const address = mesh ? mesh.address : target.host;
  const unc = address && uncPath({ host: address, share });
  const guide = guides[os];

  return (
    <>
      {connect.status === "ready" && (
        <Segmented
          label="連線方式"
          value={method}
          options={methods}
          onChange={setMethod}
          stretch
          className="mb-4"
        />
      )}
      <Section
        caption={handheld ? (mesh ? "電腦位址" : "連線位址") : "開啟"}
        action={
          !handheld && (
            <Segmented size="sm" label="電腦系統" value={os} options={systems} onChange={onOs} />
          )
        }
        info={
          !handheld &&
          (os === "linux" && mesh
            ? "需要 systemd-resolved 才找得到這個名稱。" + guide.openInfo
            : os === "windows" && mesh
              ? "Windows 檔案總管使用 Connect 的 Mesh IP，不需要 VPN。" + guide.openInfo
              : guide.openInfo)
        }
        footer={
          handheld
            ? "用電腦開啟這一頁，會列出步驟。"
            : os === "windows" && !unc
              ? undefined
              : guide.open
        }
      >
        {connect.status === "error" && (
          <ActionRow
            icon={CloudOff}
            label="無法取得 Connect 設定"
            detail="按一下重試"
            onClick={connect.retry}
          />
        )}
        {connect.status !== "ready" && <Row icon={Network} label="先連上實驗室網路或 VPN" />}
        {mesh?.missing && <MissingRow missing={mesh.missing} />}
        {!handheld && os === "macos" && (
          <Row
            icon={FolderOpen}
            label="在 Finder 開啟"
            trailing={
              <Button asChild size="sm" className="rounded-full">
                <a href={url} aria-label={`在 Finder 開啟 ${share}`}>
                  開啟
                </a>
              </Button>
            }
          />
        )}
        {(handheld || os !== "windows") && (
          <CopyRow
            key={url}
            label={handheld ? (mesh ? "macOS、Linux" : "手機、macOS、Linux") : "位址"}
            value={url}
          />
        )}
        {(handheld || os === "windows") &&
          (unc ? (
            <CopyRow key={unc} label={handheld ? "Windows" : "位址"} value={unc} />
          ) : (
            <Row
              icon={CloudOff}
              label="尚無 Windows 連線位址"
              detail="請稍後再試，或切換到實驗室網路或 VPN。"
            />
          ))}
        {!mesh && (
          <DocLink topic="warp-setup" variant="row">
            安裝 VPN
          </DocLink>
        )}
      </Section>
      <Section
        caption="登入"
        info={handheld ? "用 NAS 帳號和 NAS 密碼登入。" : guide.doneDetail}
        footer={
          handheld
            ? !mesh &&
              handheld === "ios" &&
              "iPhone 和 iPad 可用「檔案」App，點 ⋯ ›「連接伺服器」，貼上 smb:// 位址。"
            : guide.signIn
        }
      >
        <CopyRow icon={HardDrive} label="NAS 帳號" value={account.username} />
        <PasswordRows account={account} password={password} />
      </Section>
      {!handheld && mesh && (os !== "windows" || unc) ? (
        <Mount connect={mesh} share={share} os={os} caption="自動掛載" />
      ) : (
        <Section label="說明">
          <DocLink topic="nas-mount" variant="row">
            掛載 NAS 資料夾
          </DocLink>
        </Section>
      )}
    </>
  );
}
