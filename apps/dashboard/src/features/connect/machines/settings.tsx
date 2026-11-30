import { RotateCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { Field, Group, settingsInput, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { cancelCommand, renameMachine, sendCommand, setAutoUpdate } from "../api/client";
import { isConnectError } from "../api/request";
import type { CommandKind } from "../api/types";
import { hasUpdate, isDnsLabel } from "../lib/format";
import { useConnectRefresh } from "../lib/query";
import { RemoveMachine } from "../deletion/remove-machine";
import { MachineHeader, type MachineProps } from "./machine-screen";

const commandWords: Record<CommandKind, string> = {
  restart: "重新啟動",
  update: "更新",
  remove: "移除",
};

/** 設定 (proposal §2.8): update, restart, auto-update, name, remove. */
export function SettingsPage({ machine, role, nav }: MachineProps) {
  const refresh = useConnectRefresh();
  const [confirm, setConfirm] = useState<CommandKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const pending = machine.pendingCommand;
  const update = hasUpdate(machine);

  async function run(kind: CommandKind) {
    setBusy(true);
    try {
      const result = await sendCommand(
        machine.id,
        kind,
        kind === "update" ? (machine.latestVersion ?? undefined) : undefined,
      );
      toast.success(
        result.queued && !machine.online ? "機器離線，上線後執行" : `已送出${commandWords[kind]}`,
      );
      setConfirm(null);
      void refresh();
    } catch (failure) {
      // Another command is already waiting: show it instead of an error.
      if (isConnectError(failure) && failure.httpStatus === 409) {
        setConfirm(null);
        void refresh();
      } else toast.error(errorMessage(failure, "暫時無法送出指令。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <MachineHeader machine={machine} nav={nav} title="設定" />
      <Group title="hsulabd">
        <ul className="-mx-4 divide-y divide-border sm:mx-0">
          <li className="flex min-h-16 flex-wrap items-center gap-3 px-4 py-3 sm:px-1">
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">
                版本 {machine.daemonVersion ?? "未知"}
              </span>
              <span className="block text-[13px] text-muted-foreground">
                {update ? `有新版本 ${machine.latestVersion}` : "是最新版"}
              </span>
            </span>
            {update && role.manage && (
              <Button
                className="h-10 rounded-full"
                disabled={busy || Boolean(pending)}
                onClick={() => setConfirm("update")}
              >
                更新 hsulabd
              </Button>
            )}
          </li>
          {pending && (
            <li className="flex min-h-14 items-center gap-3 px-4 py-3 sm:px-1">
              <span className="min-w-0 flex-1 text-[14px]">
                {commandWords[pending.kind]}
                {machine.online ? "執行中…" : " · 機器離線，上線後執行"}
              </span>
              {role.manage && (
                <Button
                  variant="ghost"
                  className="h-9 rounded-full"
                  onClick={() =>
                    void cancelCommand(machine.id, pending.id).then(
                      () => void refresh(),
                      (failure: unknown) => toast.error(errorMessage(failure, "暫時無法取消。")),
                    )
                  }
                >
                  取消
                </Button>
              )}
            </li>
          )}
          {role.manage && (
            <li>
              <SwitchRow
                id="auto-update"
                title="自動更新"
                hint="沒有連線 10 分鐘後安裝，最晚 24 小時。每次都會驗證發行簽章。"
                checked={machine.autoUpdate ?? true}
                disabled={busy}
                onChange={(value) => {
                  setBusy(true);
                  setAutoUpdate(machine.id, value)
                    .then(
                      () => void refresh(),
                      (failure: unknown) => toast.error(errorMessage(failure, "暫時無法變更。")),
                    )
                    .finally(() => setBusy(false));
                }}
              />
            </li>
          )}
          {role.manage && (
            <li className="flex min-h-16 items-center gap-3 px-4 py-3 sm:px-1">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">重新啟動 hsulabd</span>
                <span className="block text-[13px] text-muted-foreground">
                  連線會中斷幾秒，之後自動回來。
                </span>
              </span>
              <Button
                variant="outline"
                className="h-10 rounded-full"
                disabled={busy || Boolean(pending)}
                onClick={() => setConfirm("restart")}
              >
                <RotateCw aria-hidden />
                重新啟動
              </Button>
            </li>
          )}
        </ul>
      </Group>

      <Group title="連線">
        <p className="px-1 text-[14px]">
          {machine.online
            ? `${machine.transport?.toUpperCase() ?? "已連線"}${machine.connectedAt ? ` · ${formatShortDate(machine.connectedAt)} 連上` : ""}`
            : machine.lastOnlineAt
              ? `離線 · 最後上線 ${formatShortDate(machine.lastOnlineAt)}`
              : "離線"}
        </p>
      </Group>

      <Group title="名稱與類型">
        <div className="flex min-h-14 flex-wrap items-center gap-3 px-1">
          <span className="min-w-0 flex-1 text-[14px]">
            <span className="font-mono">{machine.name}</span> ·{" "}
            {machine.kind === "LAB" ? "實驗室機器" : "個人機器"}
          </span>
          {role.manage && (
            <Button variant="ghost" className="h-9 rounded-full" onClick={() => setRenaming(true)}>
              改名
            </Button>
          )}
        </div>
      </Group>

      {role.manage && (
        <Group title="移除機器">
          <div className="flex flex-wrap items-center gap-3 px-1">
            <p className="min-w-0 flex-1 text-[13.5px] text-pretty text-muted-foreground">
              移除後，hsulabd 會停止並解除安裝，分享出去的存取與路由一起結束。
            </p>
            <Button
              variant="ghost"
              className="h-10 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setRemoving(true)}
            >
              <Trash2 aria-hidden />
              移除 {machine.name}
            </Button>
          </div>
        </Group>
      )}

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        busy={busy}
        title={
          confirm === "update"
            ? `更新 ${machine.name} 的 hsulabd？`
            : `重新啟動 ${machine.name} 的 hsulabd？`
        }
        description={
          confirm === "update"
            ? `安裝 ${machine.latestVersion ?? "最新版"}，驗證發行簽章後重新連線。開著的連線會中斷。`
            : "開著的 SSH 與轉發連線會中斷，幾秒後可以重新連線。"
        }
        confirmLabel={confirm === "update" ? "更新" : "重新啟動"}
        onConfirm={() => confirm && void run(confirm)}
      />
      <RenameSheet
        open={renaming}
        onOpenChange={setRenaming}
        current={machine.name}
        machineId={machine.id}
        onRenamed={(name) => {
          void refresh();
          nav.replace({ name: "machine", machine: name, page: "settings" });
        }}
      />
      <RemoveMachine
        machine={machine}
        role={role}
        open={removing}
        onOpenChange={setRemoving}
        onRemoved={() => {
          void refresh();
          nav.replace({ name: "machines", scope: "mine" });
        }}
      />
    </>
  );
}

function RenameSheet({
  open,
  onOpenChange,
  current,
  machineId,
  onRenamed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: string;
  machineId: string;
  onRenamed: (name: string) => void;
}) {
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = isDnsLabel(name) && name !== current;
  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title="改名"
      description="每個人的 hosts 與 SSH 設定會在約 1 秒內跟著更新；舊網址 30 天內會自動導向。"
      submitLabel="改名"
      busy={busy}
      disabled={!valid}
      error={error}
      onSubmit={() => {
        setBusy(true);
        setError("");
        renameMachine(machineId, name)
          .then((result) => {
            toast.success(`已改名為 ${result.name}`);
            onOpenChange(false);
            onRenamed(result.name);
          })
          .catch((failure: unknown) => setError(errorMessage(failure, "暫時無法改名。")))
          .finally(() => setBusy(false));
      }}
    >
      <Field id="machine-name" label="名稱">
        <Input
          id="machine-name"
          value={name}
          onChange={(event) => setName(event.target.value.trim().toLowerCase())}
          className={settingsInput}
          autoComplete="off"
        />
        <p className="text-[12.5px] text-muted-foreground">
          {name && !isDnsLabel(name)
            ? "只能用小寫英文字母、數字與 -，最多 40 個字。"
            : `SSH：${name || current}.ssh.hsulab.internal`}
        </p>
      </Field>
    </EditSheet>
  );
}
