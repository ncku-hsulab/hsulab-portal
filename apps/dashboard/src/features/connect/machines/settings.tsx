import {
  Cpu,
  Download,
  Loader,
  Radio,
  RefreshCcw,
  RotateCw,
  Server,
  Tag,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import {
  FieldRow,
  InsetGroup,
  insetControl,
  Row,
  RowButton,
  ToggleRow,
} from "@/components/inset-group";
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
      <MachineHeader title="設定" />
      <InsetGroup
        caption="hsulabd"
        info="自動更新在沒有連線 10 分鐘後安裝，最晚 24 小時；每次都驗證發行簽章。重新啟動時連線會中斷幾秒。"
      >
        <Row
          icon={Cpu}
          label="版本"
          value={update ? `有新版 ${machine.latestVersion}` : (machine.daemonVersion ?? "未知")}
          tone={update ? "warn" : "default"}
        />
        {pending && (
          <Row
            icon={Loader}
            label={commandWords[pending.kind]}
            value={machine.online ? "執行中" : "上線後執行"}
            trailing={
              role.manage ? (
                <RowButton
                  onClick={() =>
                    void cancelCommand(machine.id, pending.id).then(
                      () => void refresh(),
                      (failure: unknown) => toast.error(errorMessage(failure, "暫時無法取消。")),
                    )
                  }
                >
                  取消
                </RowButton>
              ) : undefined
            }
          />
        )}
        {update && role.manage && (
          <Row
            icon={Download}
            label="更新 hsulabd"
            action
            disabled={busy || Boolean(pending)}
            onClick={() => setConfirm("update")}
          />
        )}
        {role.manage && (
          <ToggleRow
            icon={RefreshCcw}
            label="自動更新"
            checked={machine.autoUpdate ?? true}
            busy={busy}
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
        )}
        {role.manage && (
          <Row
            icon={RotateCw}
            label="重新啟動 hsulabd"
            action
            disabled={busy || Boolean(pending)}
            onClick={() => setConfirm("restart")}
          />
        )}
      </InsetGroup>

      <InsetGroup caption="連線">
        <Row
          icon={Radio}
          label={machine.online ? "已連線" : "離線"}
          detail={
            machine.online
              ? machine.connectedAt && `${formatShortDate(machine.connectedAt)} 連上`
              : machine.lastOnlineAt && `最後上線 ${formatShortDate(machine.lastOnlineAt)}`
          }
          value={machine.online ? machine.transport?.toUpperCase() : undefined}
          tone={machine.online ? "good" : "muted"}
        />
      </InsetGroup>

      <InsetGroup
        caption="一般"
        info="改名後，每個人的 hosts 與 SSH 設定約 1 秒內跟著更新；舊網址 30 天內會自動導向。"
      >
        <Row
          icon={Tag}
          label="名稱"
          value={<span className="font-mono">{machine.name}</span>}
          onClick={role.manage ? () => setRenaming(true) : undefined}
          chevron={role.manage}
        />
        <Row
          icon={Server}
          label="類型"
          value={machine.kind === "LAB" ? "實驗室機器" : "個人機器"}
        />
      </InsetGroup>

      {role.manage && (
        <InsetGroup
          caption="移除機器"
          info="hsulabd 會停止並解除安裝，分享出去的存取與路由一起結束。"
        >
          <Row
            icon={Trash2}
            label={`移除 ${machine.name}`}
            destructive
            onClick={() => setRemoving(true)}
          />
        </InsetGroup>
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
      info="每個人的 hosts 與 SSH 設定會在約 1 秒內跟著更新；舊網址 30 天內會自動導向。"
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
      <InsetGroup
        inset
        label="名稱"
        footnote={
          name && !isDnsLabel(name)
            ? "只能用小寫英文字母、數字與 -，最多 40 個字。"
            : `${name || current}.ssh.hsulab.internal`
        }
      >
        <FieldRow id="machine-name" label="名稱">
          <Input
            id="machine-name"
            value={name}
            onChange={(event) => setName(event.target.value.trim().toLowerCase())}
            className={`${insetControl} font-mono`}
            autoComplete="off"
          />
        </FieldRow>
      </InsetGroup>
    </EditSheet>
  );
}
