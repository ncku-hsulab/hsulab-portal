import {
  ArrowUpRight,
  Check,
  Circle,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { InfoTip } from "@/components/info-tip";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { Chip, LinkRow } from "@/components/resource-list";
import { Group, SaveBar, SubHeader } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { ViewTransition } from "@/components/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { CopyRow } from "@/features/applications/components/app-shared";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { useNestedPages } from "@/lib/nested-pages";
import { cn } from "@/lib/utils";
import {
  changeNasPassword,
  checkNasPassword,
  getMyNas,
  nasStatus,
  type NasAccount,
} from "./client";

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
      <section aria-label="NAS 帳號" className="mb-6 rounded-3xl bg-card p-5 ring-1 ring-border/70">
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
        info="要在電腦上掛載資料夾（檔案總管、Finder）時才需要。SMB 不支援單一登入，需連上實驗室網路或 VPN，並使用 NAS 帳號與下方設定的密碼。"
      >
        <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          <ul className="divide-y divide-border">
            <CopyRow label="個人資料夾" value={smbPath} />
            <CopyRow label="使用者名稱" value={account.username} />
          </ul>
          <LinkRow
            href={viewPath({ name: "password" })}
            icon={KeyRound}
            title="SMB 密碼"
            summary={
              account.passwordSetAt
                ? `上次設定 ${new Date(account.passwordSetAt).toLocaleDateString()}`
                : "尚未設定"
            }
            onOpen={openPassword}
          />
        </div>
      </Group>
    </>
  );
}

/** 24 characters from an unambiguous set, with every class present: ~145 bits. */
function randomPassword(): string {
  const sets = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "!#%+-=?@_~"];
  const all = sets.join("");
  const pick = (chars: string) => {
    const limit = 256 - (256 % chars.length);
    for (;;) {
      const [byte] = crypto.getRandomValues(new Uint8Array(1));
      if (byte! < limit) return chars[byte! % chars.length]!;
    }
  };
  for (;;) {
    const value = Array.from({ length: 24 }, () => pick(all)).join("");
    if (sets.every((chars) => [...value].some((char) => chars.includes(char)))) return value;
  }
}

type Strength = Awaited<ReturnType<typeof checkNasPassword>>;
type Check = "ok" | "bad" | "wait" | "idle";

function PasswordView({
  account,
  back,
  onDone,
  onUnknown,
}: {
  account: NasAccount;
  back: () => void;
  onDone: () => void;
  onUnknown: () => void;
}) {
  const reauth = useReauth();
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  // The NAS's score for one exact password; stale once the password changes.
  const [scoredFor, setScoredFor] = useState<{ password: string; result: Strength | null } | null>(
    null,
  );
  const [generated, setGenerated] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef("");
  const active = account.status === "ACTIVE";
  const longEnough = password.length >= 16 && new TextEncoder().encode(password).length <= 127;

  const strength = scoredFor?.password === password ? scoredFor.result : null;
  const checking = longEnough && active && scoredFor?.password !== password;

  // Ask the NAS to score the password once typing pauses.
  useEffect(() => {
    latest.current = password;
    if (!longEnough || !active) return;
    const timer = setTimeout(async () => {
      try {
        const result = await checkNasPassword(password);
        if (latest.current === password) setScoredFor({ password, result });
      } catch (failure) {
        if (latest.current !== password) return;
        setScoredFor({ password, result: null });
        setError(errorMessage(failure, "暫時無法檢查密碼強度。"));
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [password, longEnough, active]);

  function change(value: string, fromGenerator = false) {
    setPassword(value);
    setGenerated(fromGenerator);
    setCopied(false);
    setError("");
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      toast.error("無法存取剪貼簿，請手動複製。");
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !strength?.acceptable) return;
    setBusy(true);
    setError("");
    try {
      await reauth(() => changeNasPassword(account, password));
      toast.success("SMB 密碼已更新，請同步更新電腦上儲存的密碼");
      onDone();
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "nas_password_result_unknown")
        onUnknown();
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "SMB 密碼暫時無法更新。"));
    } finally {
      setBusy(false);
    }
  }

  const scored = strength !== null;
  const strong = scored && strength.score === 4 && strength.entropy >= 60;
  const state = (ok: boolean | null): Check =>
    ok === null ? (checking ? "wait" : "idle") : ok ? "ok" : "bad";
  const checks: { label: string; state: Check }[] = [
    { label: "至少 16 個字元", state: password ? (longEnough ? "ok" : "bad") : "idle" },
    { label: "NAS 評為最高強度", state: state(scored ? strong : null) },
    {
      label: "不含姓名、帳號或 Email",
      // Only the server knows these; a strong password it still refuses contains one.
      state: state(scored && strong ? strength.acceptable : null),
    },
  ];

  return (
    <form onSubmit={(event) => void submit(event)}>
      <SubHeader
        back="NAS 帳號"
        onBack={back}
        title="SMB 密碼"
        info="只用於 SMB 掛載。設定後也能用 NAS 帳號與這組密碼直接登入 DSM，所以要和其他服務的密碼不同。"
      />

      <div className="mb-6 flex gap-3 rounded-2xl bg-warning-soft px-4 py-3.5 text-warning">
        <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="text-[14px] leading-relaxed">
          <p className="font-semibold">這組密碼能直接登入 NAS，必須非常安全</p>
          <p className="mt-0.5 opacity-90">請使用隨機產生的密碼，並存進密碼管理器。</p>
        </div>
      </div>

      {account.errorCode === "nas_password_result_unknown" && (
        <Notice tone="warning" className="mb-6">
          上次更新沒有確認結果。若還記得當時的新密碼，先試著用它連線；否則重新設定。
        </Notice>
      )}

      <Button
        type="button"
        className="mb-4 h-12 w-full rounded-2xl text-[15px]"
        disabled={busy || !active}
        onClick={() => {
          change(randomPassword(), true);
          setVisible(true);
        }}
      >
        <Sparkles />
        {generated ? "重新產生" : "產生隨機密碼"}
      </Button>

      <div className="overflow-hidden rounded-2xl border border-border bg-card focus-within:ring-2 focus-within:ring-ring/40">
        <label htmlFor="nas-password" className="block px-4 pt-3 text-[12px] text-muted-foreground">
          新密碼
        </label>
        <div className="flex items-center pr-1.5 pb-1 pl-4">
          <input
            id="nas-password"
            type={visible ? "text" : "password"}
            value={password}
            autoComplete="new-password"
            spellCheck={false}
            autoCapitalize="off"
            maxLength={127}
            disabled={busy || !active}
            onChange={(event) => change(event.target.value)}
            className="h-11 min-w-0 flex-1 bg-transparent font-mono text-[16px] tracking-tight outline-none"
          />
          <button
            type="button"
            aria-label={visible ? "隱藏密碼" : "顯示密碼"}
            aria-pressed={visible}
            onClick={() => setVisible(!visible)}
            className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted"
          >
            {visible ? (
              <EyeOff className="size-4" aria-hidden />
            ) : (
              <Eye className="size-4" aria-hidden />
            )}
          </button>
          <button
            type="button"
            aria-label="複製密碼"
            disabled={!password}
            onClick={() => void copy()}
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-full hover:bg-muted disabled:opacity-40",
              copied ? "text-success" : "text-muted-foreground",
            )}
          >
            {copied ? (
              <Check className="size-4" aria-hidden />
            ) : (
              <Copy className="size-4" aria-hidden />
            )}
          </button>
        </div>
      </div>
      {generated && (
        <p className="mt-2 px-1 text-[13px] text-muted-foreground" aria-live="polite">
          {copied ? "已複製，記得存進密碼管理器。" : "儲存前先複製並存進密碼管理器。"}
        </p>
      )}

      <ul aria-label="密碼條件" className="mt-5 grid gap-2.5 px-1">
        {checks.map((item) => (
          <li key={item.label} className="flex items-center gap-2.5 text-[14px]">
            <CheckIcon state={item.state} />
            <span
              className={cn(
                item.state === "ok" && "text-foreground",
                item.state === "bad" && "text-destructive",
                (item.state === "idle" || item.state === "wait") && "text-muted-foreground",
              )}
            >
              {item.label}
            </span>
          </li>
        ))}
      </ul>

      <SaveBar
        label="更新密碼"
        busy={busy}
        disabled={!active || !strength?.acceptable}
        error={error}
      />
    </form>
  );
}

function CheckIcon({ state }: { state: Check }) {
  if (state === "wait")
    return <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="檢查中" />;
  if (state === "ok") return <Check className="size-4 text-success" aria-label="符合" />;
  if (state === "bad") return <X className="size-4 text-destructive" aria-label="不符合" />;
  return <Circle className="size-4 text-muted-foreground/50" aria-hidden />;
}
