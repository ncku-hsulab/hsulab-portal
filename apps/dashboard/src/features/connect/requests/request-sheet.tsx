import { Laptop } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { CheckRows, ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import {
  ActionRow,
  FieldRow,
  NavigationRow,
  Section,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { Input } from "@ncku-hsulab/ui/input";
import { DelayedSpinner } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Textarea } from "@ncku-hsulab/ui/textarea";
import { InstallSection } from "@/features/cli/install-section";
import { useThisPlatform, type Platform } from "@/features/cli/session";
import { DocLink } from "@/features/docs/doc-link";
import { errorMessage } from "@/lib/errors";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { createRequest, getDeviceChain, getMachine } from "../api/client";
import { isConnectError } from "../api/request";
import type { AccessRequest, DeviceKey, Machine, MachineDetail, Permission } from "../api/types";
import { connectPath } from "../views";
import { cliCommands } from "../lib/cli-commands";
import { durationSeconds, isAccountName, left } from "../lib/format";
import { useConnect, useConnectRefresh, type ConnectResource } from "../lib/query";
import { Terminal } from "../lib/ui";
import { loadMachines } from "../machines/machines-query";
import { ownComputers } from "../machines/shared-access";
import { readNetwork, type NetworkSnapshot } from "../network/model";
import { keyIdOf } from "../signing/bytes";
import { durationChoices, newDraft, type RequestDraft } from "./draft";

const MAX_REASON = 280;
/** While no computer is there yet, how often the sheet looks for the one being signed in. */
const DEVICE_POLL_MS = 3_000;

type Target = Pick<Machine, "id" | "name">;

/** What a request can name: `id` is its key at Connect. */
export type RequestDevices = {
  /** The person's computers that joined Connect and can be connected from. */
  ready: { id: string; label: string }[];
  /** Theirs too, but nobody decided who may connect yet, so no address: names. */
  waiting: string[];
  /** Any key of theirs, for a request that is not for one computer (SSH). */
  any: string | null;
};

/**
 * A port opens only to a computer that joined Connect, which proves its own machine key: a request
 * for ports names that key, never the CLI's on the same computer. Pure, for tests.
 */
export async function requestDevices(
  keys: readonly DeviceKey[],
  machines: readonly Pick<MachineDetail, "id" | "name" | "machineKeyId">[],
  network: NetworkSnapshot,
): Promise<RequestDevices> {
  const live = keys.filter((key) => key.kind !== "PASSKEY" && !key.revokedAt);
  const joined = new Set(network.nodes.filter((node) => node.address).map((node) => node.id));
  const byKey = new Map<string, DeviceKey>();
  for (const key of live) if (key.kind === "MACHINE") byKey.set(await keyIdOf(key.publicKey), key);
  const known = machines.flatMap((machine) => {
    const key = machine.machineKeyId && byKey.get(machine.machineKeyId);
    return key ? [{ machine, key }] : [];
  });
  return {
    ready: known
      .filter(({ machine }) => joined.has(machine.id))
      .map(({ machine, key }) => ({ id: key.id, label: machine.name })),
    waiting: known
      .filter(({ machine }) => !joined.has(machine.id))
      .map(({ machine }) => machine.name),
    any: live[0]?.id ?? null,
  };
}

async function loadDevices(target: string, signal: AbortSignal): Promise<RequestDevices> {
  const [chain, machines, network] = await Promise.all([
    getDeviceChain(signal),
    loadMachines("mine")(signal),
    readNetwork(signal),
  ]);
  const own = ownComputers(machines.items).filter((machine) => machine.id !== target);
  return requestDevices(
    chain.keys,
    await Promise.all(own.map((machine) => getMachine(machine.id, signal))),
    network,
  );
}

/**
 * 請求存取 from any page: `ask(machine, draft)` opens the sheet, `sheet` goes on the page. Each
 * request is a fresh sheet, so nothing typed for another machine is carried over.
 */
export function useRequestSheet(onSent?: (request: AccessRequest) => void) {
  const [asked, setAsked] = useState<{ machine: Target; draft: RequestDraft } | null>(null);
  return {
    ask: (machine: Target, draft: RequestDraft = newDraft()) => setAsked({ machine, draft }),
    sheet: asked && <RequestSheet {...asked} onClose={() => setAsked(null)} onSent={onSent} />,
  };
}

/**
 * 請求存取 (proposal §2.9): what, for how long, why, and which of the person's computers will
 * use it. Services open to that computer only (design §1), so a person without one adds it first;
 * what they typed stays. SSH is in the browser and answered with a share: it names no computer.
 */
function RequestSheet({
  machine,
  draft,
  onClose,
  onSent,
}: {
  machine: Target;
  draft: RequestDraft;
  onClose: () => void;
  onSent?: (request: AccessRequest) => void;
}) {
  const extending = draft.extends;
  const [forward, setForward] = useState(draft.forward);
  const [ssh, setSsh] = useState(draft.ssh);
  const [accounts, setAccounts] = useState(draft.accounts.join(" "));
  const [duration, setDuration] = useState(draft.duration);
  const [reason, setReason] = useState(draft.reason);
  const [device, setDevice] = useState(draft.device);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useConnectRefresh();
  // Set once the first read finds no computer: the step then keeps its place at the top.
  const [deviceFirst, setDeviceFirst] = useState(false);
  const [polling, setPolling] = useState(false);
  const [devices, reloadDevices] = useConnect(
    ["request-devices", machine.id],
    (signal) => loadDevices(machine.id, signal),
    { refreshMs: polling ? DEVICE_POLL_MS : undefined },
  );
  const found = devices.status === "ready" ? devices.value : null;
  const none = found !== null && (ssh ? found.any === null : found.ready.length === 0);
  if (none && !deviceFirst) setDeviceFirst(true);
  if (none !== polling) setPolling(none);
  const chosen = ssh
    ? (found?.any ?? "")
    : ((found?.ready.find((item) => item.id === device) ?? found?.ready[0])?.id ?? "");
  const accountList = accounts
    .split(/[\s,，、]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const accountsValid = accountList.every(isAccountName);
  // Extending a share that only shows the machine's state asks for that alone.
  const viewOnly = Boolean(extending) && !draft.forward && !draft.ssh;
  const valid =
    (forward || ssh || viewOnly) && reason.trim().length > 0 && Boolean(chosen) && accountsValid;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const permissions: Permission[] = [
        "VIEW",
        ...(forward ? ["FORWARD" as const] : []),
        ...(ssh ? ["SSH" as const] : []),
      ];
      const sent = await createRequest({
        machineId: machine.id,
        permissions,
        sshAccounts: ssh ? accountList : [],
        durationSec: durationSeconds(duration),
        reason: reason.trim(),
        deviceKeyId: chosen,
      });
      toast.success("已送出請求", {
        description: "對方核准後會通知你。24 小時內沒處理會自動過期。",
      });
      void refresh();
      onClose();
      onSent?.(sent);
    } catch (failure) {
      setError(requestFailure(failure, Boolean(extending)));
    } finally {
      setBusy(false);
    }
  }

  const deviceStep = (
    <RequestDevice
      devices={devices}
      ssh={ssh}
      chosen={chosen}
      onChoose={setDevice}
      onRetry={reloadDevices}
    />
  );
  return (
    <EditSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={extending ? `延長使用 ${machine.name}` : `請求使用 ${machine.name}`}
      submitLabel="送出請求"
      busy={busy}
      disabled={!valid}
      error={error}
      onSubmit={() => void submit()}
    >
      {deviceFirst && deviceStep}
      <Section
        caption="需要"
        info="服務只開放給你選的一台電腦。SSH 在瀏覽器開啟終端機，由對方用「分享」開放。"
      >
        <CheckRows
          options={[
            { key: "forward", label: "使用服務" },
            { key: "ssh", label: "SSH", hint: "在瀏覽器開啟終端機" },
          ]}
          value={[...(forward ? ["forward"] : []), ...(ssh ? ["ssh"] : [])]}
          onChange={(next) => {
            setForward(next.includes("forward"));
            setSsh(next.includes("ssh"));
          }}
        />
      </Section>
      <Section label="請求內容">
        {ssh && (
          <FieldRow
            id="request-accounts"
            label="本機帳號"
            hint={
              !accountsValid ? (
                <span className="text-destructive">帳號名稱只能用小寫英文、數字、_ 與 -。</span>
              ) : undefined
            }
          >
            <Input
              id="request-accounts"
              value={accounts}
              onChange={(event) => setAccounts(event.target.value.toLowerCase())}
              placeholder="選填，例如 xiaoming"
              className={insetControl}
              aria-invalid={!accountsValid || undefined}
            />
          </FieldRow>
        )}
        <FieldRow
          id="request-reason"
          label="原因"
          stacked
          hint={
            <span className="block text-right tabular-nums">
              {reason.length} / {MAX_REASON}
            </span>
          }
        >
          <Textarea
            id="request-reason"
            value={reason}
            maxLength={MAX_REASON}
            onChange={(event) => setReason(event.target.value)}
            placeholder="跑 thesis 實驗，需要 GPU 1"
            className={cn(insetControl, "h-auto min-h-24 resize-none py-1")}
          />
        </FieldRow>
      </Section>
      <Section
        caption="時間"
        footer={extending ? `目前的存取${left(extending)}；從核准時重新計算。` : undefined}
      >
        <ChoiceRows
          name="request-duration"
          value={duration}
          onChange={setDuration}
          options={durationChoices(extending).map(({ value, label }) => ({ value, label }))}
        />
      </Section>
      {!deviceFirst && deviceStep}
    </EditSheet>
  );
}

/** Why a request was refused, in words that say what to do next. Pure, for tests. */
export function requestFailure(failure: unknown, extending: boolean): string {
  // Only later ends than this share's are offered: another share already lasts as long, or this
  // Connect does not extend shares yet.
  if (extending && isConnectError(failure) && failure.code === "already_granted")
    return "目前不能延長。你可能已有更長的存取，否則請在到期後重新請求。";
  return errorMessage(failure, "暫時無法送出請求。");
}

/**
 * 要在哪台電腦使用: a choice among the person's computers, or the one step that adds one. For SSH no
 * computer matters; Connect only wants to know that the person signed in on one.
 */
export function RequestDevice({
  devices,
  ssh,
  chosen,
  onChoose,
  onRetry,
}: {
  devices: ConnectResource<RequestDevices>;
  ssh: boolean;
  chosen: string;
  onChoose: (id: string) => void;
  onRetry: () => void;
}): ReactNode {
  const here = useThisPlatform();
  const [platform, setPlatform] = useState<Platform | null>(null);
  const caption = "要在哪台電腦使用";
  if (devices.status === "loading") return <ListSkeleton variant="value" caption rows={1} />;
  if (devices.status === "error")
    return (
      <Section caption={caption}>
        <ActionRow label="重新載入電腦" detail={devices.message} onClick={onRetry} />
      </Section>
    );
  const { ready, waiting, any } = devices.value;
  if (!ssh && ready.length > 0)
    return (
      <Section caption={caption} info="核准的存取只給你選的那台電腦，其他電腦不變。">
        <ChoiceRows
          name="request-device"
          value={chosen}
          onChange={onChoose}
          options={ready.map(({ id, label }) => ({ value: id, label, icon: Laptop }))}
        />
      </Section>
    );
  if (!ssh)
    return (
      <Section
        caption={caption}
        info="服務只開放給已加入 Connect 的電腦。"
        footer="在新分頁完成後，會自動出現在這裡。"
      >
        {waiting.map((name) => (
          <NavigationRow
            key={name}
            icon={Laptop}
            title={name}
            subtitle="先決定誰可以連線"
            href={connectPath({ name: "machine", machine: name, page: "overview" })}
            external
          />
        ))}
        <NavigationRow
          icon={Laptop}
          title="加入你的電腦"
          subtitle="要連線的電腦也要加入 Connect"
          href={connectPath({ name: "add" })}
          external
        />
      </Section>
    );
  if (any !== null) return null;
  return (
    <>
      <Section
        caption="先登入一台電腦"
        info={
          <>
            請求要由你登入過的電腦確認身分。{" "}
            <DocLink topic="cli" section="sign-in" variant="info" />
          </>
        }
        footer="做完下面兩步，它會自動出現在這裡。"
      >
        <ValueRow
          icon={Laptop}
          label="等待你的電腦登入"
          trailing={<DelayedSpinner pending label="等待中" className="size-4" />}
        />
      </Section>
      <InstallSection step={1} platform={platform ?? here} onPlatform={setPlatform} />
      <Section caption="2 · 登入" footer="登入後，在瀏覽器授權這台電腦。">
        <Terminal lines={[cliCommands.signIn]} copy={cliCommands.signIn} />
      </Section>
    </>
  );
}
