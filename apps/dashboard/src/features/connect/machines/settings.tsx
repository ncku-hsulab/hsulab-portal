import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import {
  Cpu,
  Download,
  Loader,
  ArrowRightLeft,
  Radio,
  RefreshCcw,
  RotateCw,
  Server,
  Tag,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import {
  ActionRow,
  CopyRow,
  FieldRow,
  Row,
  RowButton,
  Section,
  ToggleRow,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { Input } from "@ncku-hsulab/ui/input";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { cancelCommand, renameMachine, sendCommand, setAutoUpdate } from "../api/client";
import { isConnectError } from "../api/request";
import type { CommandKind } from "../api/types";
import { hasUpdate, isDnsLabel, meshAddress } from "../lib/format";
import { useConnectRefresh } from "../lib/query";
import { askReconfirm, ReconfirmAfterRename, useRenameEffect } from "./reconfirm";
import { RemoveMachine } from "../deletion/remove-machine";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { DocLink } from "@/features/docs/doc-link";

const commandWords: Record<CommandKind, string> = {
  restart: "重新啟動",
  update: "更新",
  remove: "移除",
};

/** 設定 (proposal §2.8): update, restart, auto-update, name, remove. */
export function SettingsPage({ machine, access, nav }: MachineProps) {
  const refresh = useConnectRefresh();
  const [confirm, setConfirm] = useState<CommandKind | null>(null);
  const [busy, setBusy] = useState(false);
  // A command being sent refuses another at once; the rows grey out only past 300 ms.
  const slow = useDelayedPending(busy);
  const [renaming, setRenaming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const effect = useRenameEffect(machine);
  const pending = machine.pendingCommand;
  const update = hasUpdate(machine);
  // The relay records lastOnlineAt on both transitions. Older responses lack connectedAt.
  const changedAt = machine.online
    ? (machine.connectedAt ?? machine.lastOnlineAt)
    : machine.lastOnlineAt;

  async function run(kind: CommandKind) {
    if (busy) return;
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
      <div className="@container mb-6">
        <div className="grid items-start gap-6 @2xl:grid-cols-2 [&>section]:mb-0">
          <Section caption="機器">
            <Row
              icon={Tag}
              label="名稱"
              value={machine.name}
              mono
              onClick={access.can("reduce") ? () => setRenaming(true) : undefined}
              chevron={access.can("reduce")}
            />
            <ValueRow
              icon={Server}
              label="類型"
              value={machine.kind === "LAB" ? "實驗室機器" : "個人機器"}
            />
            <CopyRow label="機器 ID" value={machine.id} />
          </Section>

          <Section caption="Connect 服務">
            <ValueRow
              icon={Cpu}
              label="版本"
              value={machine.daemonVersion ?? "尚未回報"}
              detail={update ? `可更新至 ${machine.latestVersion}` : undefined}
              tone={update ? "warn" : "default"}
            />
            {pending && (
              <ValueRow
                icon={Loader}
                label={commandWords[pending.kind]}
                value={machine.online ? "執行中" : "上線後執行"}
                trailing={
                  access.can("reduce") ? (
                    <RowButton
                      onClick={() =>
                        void cancelCommand(machine.id, pending.id).then(
                          () => void refresh(),
                          (failure: unknown) =>
                            toast.error(errorMessage(failure, "暫時無法取消。")),
                        )
                      }
                    >
                      取消
                    </RowButton>
                  ) : undefined
                }
              />
            )}
            {update && access.can("reduce") && (
              <ActionRow
                icon={Download}
                label="立即更新"
                disabled={slow || Boolean(pending)}
                onClick={() => !busy && setConfirm("update")}
              />
            )}
            {access.can("reduce") && (
              <ToggleRow
                icon={RefreshCcw}
                label="自動更新"
                info="閒置 10 分鐘後安裝新版 hsulabd，最晚 24 小時內。"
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
            {access.can("reduce") && (
              <ActionRow
                icon={RotateCw}
                label="重新啟動 Connect"
                disabled={slow || Boolean(pending)}
                onClick={() => !busy && setConfirm("restart")}
              />
            )}
            <ValueRow
              icon={Radio}
              label="控制連線"
              detailLines={2}
              detail={
                changedAt
                  ? `${formatShortDate(changedAt)} ${machine.online ? "上線" : "離線"}`
                  : "尚無連線時間"
              }
              value={machine.online ? (transportText(machine.transport) ?? "已連線") : "離線"}
              info={
                <>
                  機器透過這條連線接收設定。機器之間的連線路徑在網路地圖。{" "}
                  <DocLink topic="connect-paths" section="transports" variant="info" />
                </>
              }
              tone={machine.online ? "default" : "muted"}
            />
          </Section>
        </div>
      </div>
      <Section caption="管理">
        {access.can("handover") && (
          <Row
            icon={ArrowRightLeft}
            label="移交擁有權"
            detail="原擁有者將失去管理權"
            chevron
            href={nav.href({ name: "machine", machine: machine.name, page: "handover" })}
            onNavigate={() => nav.go({ name: "machine", machine: machine.name, page: "handover" })}
          />
        )}
        {access.can("reduce") && (
          <ActionRow
            icon={Trash2}
            label="移除機器"
            detail="停用分享與對外網址，解除安裝 Connect"
            detailLines={2}
            destructive
            onClick={() => setRemoving(true)}
          />
        )}
      </Section>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        busy={busy}
        title={
          confirm === "update"
            ? `更新 ${machine.name} 的 Connect 服務？`
            : `重新啟動 ${machine.name} 的 Connect 服務？`
        }
        description={
          confirm === "update"
            ? `安裝 ${machine.latestVersion ?? "最新版"} 並重新連線。開著的連線會中斷。`
            : "開著的 SSH 與轉發連線會中斷，幾秒後可以重新連線。"
        }
        confirmLabel={confirm === "update" ? "更新" : "重新啟動"}
        onConfirm={() => confirm && void run(confirm)}
      />
      <ReconfirmAfterRename machine={machine} />
      <RenameSheet
        open={renaming}
        onOpenChange={setRenaming}
        current={machine.name}
        machineId={machine.id}
        // Nothing to say for a machine that nothing connects to yet.
        effect={
          effect === "sign"
            ? "內部名稱會一起變更，用 Passkey 確認後恢復連線。"
            : effect === "wait"
              ? `內部名稱會一起變更，${machine.kind === "LAB" ? "管理員" : "擁有者"}用 Passkey 確認後恢復連線。`
              : undefined
        }
        onRenamed={(name) => {
          void refresh();
          nav.replace({ name: "machine", machine: name, page: "settings" });
          // The new name is a new page: the signature opens there.
          if (effect === "sign") askReconfirm(machine.id, name);
        }}
      />
      <RemoveMachine
        machine={machine}
        access={access}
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
  effect,
  onRenamed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  current: string;
  machineId: string;
  /** What it does to the connections, in one line. */
  effect?: string;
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
      info="其他電腦要改用新名稱連線。"
      description={effect}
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
      <Section
        label="名稱"
        footer={
          name && !isDnsLabel(name)
            ? "只能用小寫英文字母、數字與 -，最多 40 個字。"
            : meshAddress(name || current)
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
      </Section>
    </EditSheet>
  );
}

/** 「QUIC」, or TCP said as the fallback it is (the ⓘ explains why). */
function transportText(transport: string | null | undefined) {
  if (transport === "quic") return "QUIC";
  if (transport === "tcp") return "TCP（備用）";
  if (transport === "ws") return "WebSocket（備用）";
  if (transport === "ws-tunnel") return "WebSocket（經代理）";
  return undefined;
}
