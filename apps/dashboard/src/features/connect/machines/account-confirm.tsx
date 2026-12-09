import { Check, Folder, Loader2, Server, UserPlus, UserRound, UsersRound } from "lucide-react";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { useEffect, useRef, useState } from "react";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import { errorMessage } from "@/lib/errors";
import { approveAccountConfirmation, getAccountConfirmation } from "../api/client";
import type { AccountConfirmation } from "../api/types";
import { inTime } from "../lib/format";
import { useConnect } from "../lib/query";
import { Terminal } from "../lib/ui";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { DelayedSpinner, PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";

/**
 * The fixed operations hsulabd runs for a new shared-server account (design §1, "Shared-server
 * mode"): one `useradd` with a home directory and the owner-listed groups, nothing else.
 * TODO(hsulabd): confirm the exact flags (how the groups are added) against the daemon.
 */
export function accountOperations(account: string, portalUser: string, groups: string[]) {
  const comment = `HsuLab ${portalUser}`;
  return [
    `useradd -m -s /bin/bash -c "${comment}" ${groups.length ? `-G ${groups.join(",")} ` : ""}${account}`,
  ];
}

/** Where a confirmation stands, in the words the page shows. */
export function confirmationState(confirmation: AccountConfirmation, now = Date.now()) {
  const expired =
    confirmation.status === "expired" ||
    ((confirmation.status === "pending" || confirmation.status === "approved") &&
      Date.parse(confirmation.expiresAt) <= now);
  if (expired) return "expired" as const;
  if (confirmation.status === "failed")
    return confirmation.code === "already_exists" ? ("created" as const) : ("failed" as const);
  return confirmation.status;
}

const privileged = ["sudo", "wheel", "admin", "root"];

const failures: Record<string, string> = {
  account_not_mapped: "你的存取沒有對應這個帳號。",
  shared_server_disabled: "這台機器已關閉共用伺服器模式。",
  account_invalid: "帳號名稱不符合規則，或是系統帳號。",
};

/**
 * /connect/m/<machine>/accounts/confirm/<cid> (I4): the CLI asked to create an account without a
 * terminal to answer in (VS Code), and printed this page. A person approves every creation; it
 * expires two minutes after the CLI asked. Only the person who asked can approve.
 */
export function AccountConfirmPage({ machine, viewer, nav, cid }: MachineProps & { cid: string }) {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [polling, setPolling] = useState(true);
  const [confirmation, reload] = useConnect(
    ["account-confirmation", machine.id, cid],
    (signal) => getAccountConfirmation(machine.id, cid, signal),
    { fallbackMs: polling ? 1500 : undefined },
  );
  const settled =
    confirmation.status === "ready" &&
    !["pending", "approved"].includes(confirmationState(confirmation.value, now));
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- stop polling once it is decided
    if (settled) setPolling(false);
  }, [settled]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const groups = machine.policy?.ssh.sharedServer.groups ?? [];
  const back = <MachineHeader machine={machine} nav={nav} title="建立本機帳號" />;
  if (confirmation.status !== "ready")
    return (
      <>
        {back}
        {confirmation.status === "error" && confirmation.httpStatus === 404 ? (
          <Notice tone="warning">找不到這個建立請求。它可能已過期，或不是你送出的。</Notice>
        ) : (
          <PageState
            status={confirmation.status}
            message={confirmation.status === "error" ? confirmation.message : undefined}
            onRetry={reload}
            skeleton={<ListSkeleton variant="value" groups={2} rows={3} />}
          />
        )}
      </>
    );
  const value = confirmation.value;
  const state = confirmationState(value, now);
  const operations = accountOperations(value.account, viewer.username, groups);

  async function approve() {
    // Blocked from the first press; the spinner itself waits 300 ms (DESIGN.md §6.1).
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await approveAccountConfirmation(machine.id, cid);
      reload();
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法核准，沒有建立任何帳號。"));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {back}
      <Section
        caption="hsulabd 只會執行這一步"
        info={`之後要復原：在 SSH 的「由 HsuLab 建立的帳號」刪除 ${value.account}，簽署後連同家目錄一起刪除；或在機器上執行 hsulab connect machine accounts remove ${machine.name} ${value.account}。`}
      >
        <ValueRow icon={Server} label="機器" value={machine.name} />
        <ValueRow icon={UserRound} label="帳號" value={value.account} mono />
        <ValueRow icon={Folder} label="家目錄" value={`/home/${value.account}`} />
        <ValueRow
          icon={UsersRound}
          label="群組"
          value={groups.length ? groups.join("、") : "不加入"}
          tone={groups.some((group) => privileged.includes(group)) ? "warn" : "default"}
        />
      </Section>
      <Section
        caption="指令"
        footer={
          groups.some((group) => privileged.includes(group))
            ? `群組 ${groups.filter((group) => privileged.includes(group)).join("、")} 有管理權限。`
            : "不給管理權限，也不改動其他帳號。"
        }
      >
        <Terminal lines={operations} />
      </Section>
      <div aria-live="polite" className="mt-2 grid gap-4">
        {state === "pending" && (
          <>
            <p className="text-[13px] text-muted-foreground">{inTime(value.expiresAt)}失效</p>
            {error && <Notice tone="error">{error}</Notice>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="ghost"
                className="h-11 rounded-full"
                aria-disabled={busy || undefined}
                onClick={() =>
                  !busy && nav.back({ name: "machine", machine: machine.name, page: "ssh" })
                }
              >
                不要建立
              </Button>
              <Button
                className="h-11 min-w-36 rounded-full"
                aria-busy={busy || undefined}
                aria-disabled={busy || undefined}
                onClick={() => void approve()}
              >
                <DelayedSpinner pending={busy} fallback={<UserPlus aria-hidden />} />
                建立 {value.account}
              </Button>
            </div>
          </>
        )}
        {state === "approved" && (
          <Notice tone="info">
            <Loader2 className="mr-2 inline size-4 animate-spin align-[-3px]" aria-hidden />
            已核准，等待 {machine.name} 建立…
          </Notice>
        )}
        {state === "created" && (
          <Notice tone="success">
            <Check className="mr-2 inline size-4 align-[-3px]" aria-hidden />
            {value.code === "already_exists"
              ? `${value.account} 已經存在，可以直接使用。`
              : `已建立 ${value.account}。回到 VS Code 繼續連線。`}
          </Notice>
        )}
        {state === "failed" && (
          <Notice tone="error">
            {failures[value.code ?? ""] ??
              `${machine.name} 沒有建立帳號${value.code ? `（${value.code}）` : ""}。`}
            沒有任何變更。
          </Notice>
        )}
        {state === "expired" && (
          <Notice tone="warning">
            這個請求已過期，沒有建立帳號。在 VS Code 重新連線會再問一次。
          </Notice>
        )}
      </div>
    </>
  );
}
