import { Check, Loader2, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { DataState, Notice } from "@/components/page-layout";
import { Group } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { approveAccountConfirmation, getAccountConfirmation } from "../api/client";
import type { AccountConfirmation } from "../api/types";
import { inTime } from "../lib/format";
import { useConnect } from "../lib/query";
import { Terminal, code } from "../lib/ui";
import { MachineHeader, type MachineProps } from "./machine-screen";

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
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [polling, setPolling] = useState(true);
  const [confirmation, reload] = useConnect(
    ["account-confirmation", machine.id, cid],
    (signal) => getAccountConfirmation(machine.id, cid, signal),
    { refreshMs: polling ? 1500 : undefined },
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
          <DataState
            status={confirmation.status}
            message={confirmation.status === "error" ? confirmation.message : undefined}
            onRetry={reload}
          />
        )}
      </>
    );
  const value = confirmation.value;
  const state = confirmationState(value, now);
  const operations = accountOperations(value.account, viewer.username, groups);

  async function approve() {
    setBusy(true);
    setError("");
    try {
      await approveAccountConfirmation(machine.id, cid);
      reload();
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法核准，沒有建立任何帳號。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {back}
      <p className="mb-6 text-[17px] leading-relaxed text-pretty">
        要在 <span className="font-medium">{machine.name}</span> 建立帳號{" "}
        <code className={`${code} text-[17px]`}>{value.account}</code> 給你嗎？
      </p>
      <Group title="hsulabd 只會執行這一步">
        <Terminal lines={operations} />
        <ul className="mt-3 grid gap-1.5 px-1 text-[14px]">
          <li>家目錄 /home/{value.account}</li>
          <li>{groups.length ? `加入群組 ${groups.join("、")}` : "不加入其他群組"}</li>
          {groups.some((group) => privileged.includes(group)) ? (
            <li className="text-warning">
              群組 {groups.filter((group) => privileged.includes(group)).join("、")} 有管理權限。
            </li>
          ) : (
            <li className="text-muted-foreground">不會給管理權限，也不會改動其他帳號。</li>
          )}
        </ul>
      </Group>
      <Group title="之後要復原">
        <p className="px-1 text-[14px] text-pretty">
          在 {machine.name} 的「本機帳號」刪除 {value.account}
          ，會先列出家目錄大小，簽署後連同家目錄一起刪除。擁有者也可以在機器上執行{" "}
          <code className={code}>hsulab machine accounts remove {value.account}</code>。
        </p>
      </Group>
      <div aria-live="polite" className="mt-2 grid gap-4">
        {state === "pending" && (
          <>
            <p className="text-[13px] text-muted-foreground">{inTime(value.expiresAt)}失效</p>
            {error && <Notice tone="error">{error}</Notice>}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="ghost"
                className="h-11 rounded-full"
                disabled={busy}
                onClick={() =>
                  nav.back({ name: "machine", machine: machine.name, page: "accounts" })
                }
              >
                不要建立
              </Button>
              <Button
                className="h-11 min-w-36 rounded-full"
                disabled={busy}
                onClick={() => void approve()}
              >
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />}
                建立 {value.account}
              </Button>
            </div>
            <p className="text-right text-[12px] text-muted-foreground">
              不建立就關掉這頁，兩分鐘後自動失效。
            </p>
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
