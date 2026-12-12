import { cn } from "@ncku-hsulab/ui/lib/utils";
import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import {
  Cloud,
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
  UserRound,
} from "lucide-react";
import { useState } from "react";
import type { LucideIcon } from "lucide-react";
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
import type { CommandKind, Transport } from "../api/types";
import { hasUpdate, isDnsLabel } from "../lib/format";
import { useConnectRefresh } from "../lib/query";
import { RemoveMachine } from "../deletion/remove-machine";
import { Columns } from "../lib/ui";
import { MeshEnrollment } from "./mesh-enrollment";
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
  const pending = machine.pendingCommand;
  const update = hasUpdate(machine);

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
      <Columns>
        <Section
          caption="hsulabd"
          info="自動更新在沒有連線 10 分鐘後安裝，最晚 24 小時；每次都驗證發行簽章。重新啟動時連線會中斷幾秒。"
        >
          <ValueRow
            icon={Cpu}
            label="版本"
            value={update ? `有新版 ${machine.latestVersion}` : (machine.daemonVersion ?? "未知")}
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
          {update && access.can("reduce") && (
            <ActionRow
              icon={Download}
              label="更新 hsulabd"
              disabled={slow || Boolean(pending)}
              onClick={() => !busy && setConfirm("update")}
            />
          )}
          {access.can("reduce") && (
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
          {access.can("reduce") && (
            <ActionRow
              icon={RotateCw}
              label="重新啟動 hsulabd"
              disabled={slow || Boolean(pending)}
              onClick={() => !busy && setConfirm("restart")}
            />
          )}
        </Section>

        <Section caption="連線">
          {import.meta.env.VITE_CONNECT2 === "1" &&
            machine.kind === "PERSONAL" &&
            machine.mine &&
            access.can("sign") && <MeshEnrollment key={machine.id} machine={machine} />}
          <ValueRow
            icon={Radio}
            label={machine.online ? "已連線" : "離線"}
            detail={
              machine.online
                ? machine.connectedAt && `${formatShortDate(machine.connectedAt)} 連上`
                : machine.lastOnlineAt && `最後上線 ${formatShortDate(machine.lastOnlineAt)}`
            }
            value={machine.online ? transportText(machine.transport) : undefined}
            info={
              machine.online && machine.transport ? (
                <>
                  機器經 HsuLab Connect 中繼並全程加密，優先用 QUIC（UDP
                  443），換網路也不斷線。所在網路擋 UDP 時改用 TCP
                  443，功能相同、可能稍慢，並會定期再試 QUIC。{" "}
                  <DocLink topic="connect-paths" section="transports" variant="info" />
                </>
              ) : undefined
            }
            tone={machine.online ? "default" : "muted"}
          />
          <li className="px-4 py-4">
            <ConnectPath
              online={machine.online}
              transport={machine.transport}
              lastOnlineAt={machine.lastOnlineAt}
            />
          </li>
        </Section>
      </Columns>

      <Section
        caption="一般"
        info="改名後，每個人的 hosts 與 SSH 設定約 1 秒內跟著更新；舊網址 30 天內會自動導向。"
      >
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
      </Section>

      {access.can("handover") && (
        <Section caption="移交" footer="移交後由新的擁有者管理這台機器，目前的擁有者失去管理權。">
          <Row
            icon={ArrowRightLeft}
            label="移交這台機器"
            chevron
            href={nav.href({ name: "machine", machine: machine.name, page: "handover" })}
            onNavigate={() => nav.go({ name: "machine", machine: machine.name, page: "handover" })}
          />
        </Section>
      )}

      <Section caption="資訊">
        <CopyRow label="機器 ID" value={machine.id} />
      </Section>

      {access.can("reduce") && (
        <Section
          caption="移除機器"
          info="hsulabd 會停止並解除安裝，分享出去的存取與自架服務一起結束。"
        >
          <ActionRow
            icon={Trash2}
            label={`移除 ${machine.name}`}
            destructive
            onClick={() => setRemoving(true)}
          />
        </Section>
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
      <Section
        label="名稱"
        footer={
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

/**
 * The route at a glance: this machine, the HsuLab relay, you. The link carries the transport in
 * use; offline, it breaks and shows when the machine was last seen. Ink icons, no animation.
 */
function ConnectPath({
  online,
  transport,
  lastOnlineAt,
}: {
  online: boolean;
  transport: Transport | null;
  lastOnlineAt: string | null;
}) {
  const label = transportText(transport) ?? "—";
  const fallback = online && transport !== null && transport !== "quic";
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-[1fr_auto_1fr_auto_1fr] items-center gap-x-2 text-[13px]">
        <PathNode icon={Server} label="這台機器" />
        <PathLink online={online} label={online ? label : "中斷"} />
        <PathNode icon={Cloud} label="HsuLab 中繼" />
        <PathLink online={online} />
        <PathNode icon={UserRound} label="你" />
      </div>
      {online && fallback && (
        <p className="text-[13px] text-muted-foreground">
          {transport === "ws-tunnel"
            ? "所在網路的代理會檢查加密連線，改走經代理的通道。"
            : "目前不是 QUIC，所在網路可能擋住了 UDP，改用備用路徑。"}
        </p>
      )}
      {!online && lastOnlineAt && (
        <p className="text-[13px] text-muted-foreground">
          最後上線 {formatShortDate(lastOnlineAt)}
        </p>
      )}
    </div>
  );
}

function PathNode({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-1 text-center">
      <Icon aria-hidden strokeWidth={2} className="size-5 text-muted-foreground" />
      <span className="truncate text-muted-foreground">{label}</span>
    </div>
  );
}

/** The link between two nodes: solid while connected, dashed (broken) while offline. */
function PathLink({ online, label }: { online: boolean; label?: string }) {
  return (
    <div className="flex min-w-8 flex-col items-center gap-1" aria-hidden>
      <span
        className={cn(
          "h-px w-full border-t border-border",
          !online && "border-dashed",
          online && "border-foreground/40",
        )}
      />
      {label && (
        <span className="whitespace-nowrap text-[12px] text-muted-foreground">{label}</span>
      )}
    </div>
  );
}
