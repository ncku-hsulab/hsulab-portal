import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@ncku-hsulab/ui/dropdown-menu";
import { errorMessage } from "@/lib/errors";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  appliedState,
  approveRequest,
  denyRequest,
  getDeviceChain,
  getMachine,
  undoDenyRequest,
} from "../api/client";
import { isConnectError } from "../api/request";
import type { AccessRequest, Permission, RequesterDevice } from "../api/types";
import { durations, inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { NoSigningDevice } from "../lib/no-signing-device";
import { namesFor } from "../machines/machine-screen";
import { policyTime, versionOf } from "../signing/document";
import {
  boundDeviceKey,
  deviceMismatchMessage,
  type CheckedDevice,
} from "../signing/requester-device";
import { policyPreparer, useSigning } from "../signing/use-signing";
import { ChainBootstrap, hasSigningChain } from "../signing-devices/chain-bootstrap";
import { Ceremony, passkeyWaiting, type StagePhase } from "@ncku-hsulab/ui/full-screen";
import { FlowHero, SignedFingerprint } from "@/features/connect/lib/ceremony-hero";

/*
 * 核准存取請求 (v2 ceremony, 2026-11-30): who gets what on which machine as one sentence, the
 * time as a chip, the requester's device words to compare, then one Passkey. The signature
 * binds the grant to exactly the requester's device key (BE-1).
 */

type Duration = (typeof durations)[number];

/** 「王小明 可以用 SSH 登入 gpu1」: the grant as one sentence. */
export function grantSentence(who: string, machine: string, permissions: Permission[]) {
  const ssh = permissions.includes("SSH");
  const forward = permissions.includes("FORWARD");
  if (ssh && forward) return `${who} 可以用 SSH 登入 ${machine}，也能使用它的服務`;
  if (ssh) return `${who} 可以用 SSH 登入 ${machine}`;
  if (forward) return `${who} 可以使用 ${machine} 的服務`;
  return `${who} 可以查看 ${machine}`;
}

/** 「請求用 SSH 登入 gpu1」: the requester's own view of the same grant. */
export function requestSentence(machine: string, permissions: Permission[]) {
  const ssh = permissions.includes("SSH");
  const forward = permissions.includes("FORWARD");
  if (ssh && forward) return `你請求用 SSH 登入 ${machine}，並使用它的服務`;
  if (ssh) return `你請求用 SSH 登入 ${machine}`;
  if (forward) return `你請求使用 ${machine} 的服務`;
  return `你請求查看 ${machine}`;
}

/** The link's short label in the hero. */
export const linkLabel = (permissions: Permission[]) =>
  permissions.includes("SSH") ? "SSH" : permissions.includes("FORWARD") ? "服務" : "查看";

/** 「到 20:12」 today, 「到 12/3 20:12」 on another day, 「不會自動結束」 when permanent. */
export function untilLabel(end: number | null, now = Date.now()) {
  if (end === null) return "不會自動結束";
  const date = new Date(end);
  const time = date.toLocaleTimeString("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const sameDay = new Date(now).toDateString() === date.toDateString();
  return `到 ${sameDay ? "" : `${date.getMonth() + 1}/${date.getDate()} `}${time}`;
}

export function ApproveCeremony({
  request,
  device,
  now,
  settled,
  onClose,
}: {
  request: AccessRequest;
  /** The requester's device, checked against its public key; null while computing. */
  device: CheckedDevice | null;
  now: number;
  /** Already decided (a revisit): the ending from the server. */
  settled?: { status: "APPROVED"; end: number | null } | { status: "DENIED" };
  onClose: () => void;
}) {
  const who = request.requesterName ?? "成員";
  const machineName = request.machineName ?? "機器";
  const refresh = useConnectRefresh();
  const allowed: Duration[] = durations.filter(
    (option) =>
      request.durationSec === null ||
      (option.seconds !== null && option.seconds <= request.durationSec),
  );
  const [duration, setDuration] = useState<Duration>(
    allowed.find((option) => option.seconds === request.durationSec) ??
      allowed[allowed.length - 1] ??
      durations[1],
  );
  const [accounts, setAccounts] = useState<string[]>(request.sshAccounts);
  const [denying, setDenying] = useState(false);
  const [finished, setFinished] = useState<{ end: number | null } | null>(
    settled?.status === "APPROVED" ? { end: settled.end } : null,
  );
  // 拒絕 acts at once; until `undoUntil` it can be taken back (the requester is told after).
  const [denied, setDenied] = useState<{ undoUntil: number | null; note?: string } | null>(
    settled?.status === "DENIED" ? { undoUntil: null } : null,
  );
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!denied?.undoUntil) return;
    const timer = window.setInterval(() => setClock(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [denied?.undoUntil]);
  const undoLeft = denied?.undoUntil ? Math.ceil((denied.undoUntil - clock) / 1000) : 0;

  const [machine] = useConnect(
    ["machine", request.machineId],
    (signal) => getMachine(request.machineId, signal),
    { enabled: !settled },
  );
  // The approver's own chain: without one there is nothing to sign with.
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    enabled: !settled,
  });
  const noChain = chain.status === "ready" && !hasSigningChain(chain.value);
  const ssh = request.permissions.includes("SSH");
  const noAccounts = ssh && request.sshAccounts.length > 0 && accounts.length === 0;
  const blocked: ReactNode = !request.requesterDevice
    ? "請求沒有裝置資訊。拒絕後請對方從 hsulab 重新請求。"
    : !request.requesterChainRootKeyId
      ? "no_chain"
      : device && !device.ok
        ? deviceMismatchMessage
        : null;

  // The document follows the choices: a new draft whenever the time or the accounts change.
  const accountsKey = accounts.join(",");
  const isFinished = Boolean(finished);
  const deviceOk = Boolean(device?.ok);
  const prepare = useMemo(() => {
    if (machine.status !== "ready" || !deviceOk || blocked || noAccounts || isFinished) return null;
    const detail = machine.value;
    const seconds = duration.seconds;
    const chosen = accountsKey ? accountsKey.split(",") : [];
    return async () => {
      // Recomputed from the requester's public key right before signing (BE-1).
      const deviceKey = await boundDeviceKey(request.requesterDevice!);
      return policyPreparer(
        detail.id,
        {
          kind: "add-grant",
          grant: {
            id: crypto.randomUUID(),
            grantee: {
              type: "user",
              id: request.requesterUserId,
              chainRootKeyId: request.requesterChainRootKeyId ?? undefined,
            },
            permissions: request.permissions,
            sshAccounts: ssh ? chosen : [],
            deviceKey,
            expiresAt: seconds ? policyTime(new Date(Date.now() + seconds * 1000)) : undefined,
          },
        },
        {
          ...namesFor(detail),
          person: (grantee) =>
            grantee.id === request.requesterUserId ? who : namesFor(detail).person(grantee),
          device: (keyId) =>
            keyId === deviceKey ? `${who} 的 ${request.requesterDevice!.label}` : undefined,
        },
      )();
    };
    // finished stops preparing; the rest are the document's inputs.
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed on the inputs above
  }, [machine.status, deviceOk, blocked, noAccounts, duration.value, accountsKey, isFinished]);

  const submit = useCallback(
    async (envelope: Parameters<typeof approveRequest>[1]) => {
      await approveRequest(request.id, envelope);
      return machine.status === "ready"
        ? appliedState(machine.value.id, versionOf(envelope.payload))
        : undefined;
    },
    [request.id, machine],
  );
  const signing = useSigning(prepare, submit);
  const { state } = signing;
  // A choice changed and its draft is not back yet: never sign the previous one.
  const [preparedFor, setPreparedFor] = useState<string | null>(null);
  const choiceKey = `${duration.value}|${accountsKey}`;
  useEffect(() => {
    if (state.phase === "ready") setPreparedFor(choiceKey);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only when a draft arrives
  }, [state]);
  useEffect(() => {
    if (state.phase !== "done" || finished) return;
    setFinished({ end: duration.seconds ? Date.now() + duration.seconds * 1000 : null });
    void refresh();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, when the upload is done
  }, [state.phase]);

  async function deny() {
    setDenying(true);
    try {
      const { undoUntil } = await denyRequest(request.id);
      setClock(Date.now());
      setDenied({ undoUntil: undoUntil ? Date.parse(undoUntil) : null });
      void refresh();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法拒絕這個請求。"));
    } finally {
      setDenying(false);
    }
  }

  async function undo() {
    setDenying(true);
    try {
      await undoDenyRequest(request.id);
      setDenied(null);
      void refresh();
    } catch (failure) {
      // Already pending again (undone from another tab): nothing left to undo.
      if (isConnectError(failure) && failure.code === "request_not_denied") {
        setDenied(null);
        void refresh();
        return;
      }
      const expired = isConnectError(failure) && failure.code === "undo_expired";
      setDenied({
        undoUntil: null,
        note: expired
          ? `已經無法復原。${who} 可以重新請求。`
          : errorMessage(failure, "暫時無法復原，請再試一次。"),
      });
    } finally {
      setDenying(false);
    }
  }

  const phase: StagePhase =
    finished || denied
      ? "done"
      : state.phase === "waiting" || state.phase === "uploading"
        ? "waiting"
        : "idle";
  const ready = state.phase === "ready" && preparedFor === choiceKey && !blocked && !noAccounts;
  const prepared = "prepared" in state ? state.prepared : undefined;
  const review = prepared?.review;

  const notice =
    blocked === "no_chain" ? (
      <NoSigningDevice name={who} after="建立後請對方從 hsulab 重新請求；這個請求可以先拒絕。" />
    ) : blocked ? (
      <Notice tone="warning">{blocked}</Notice>
    ) : state.phase === "error" ? (
      <Notice tone="error">{state.message}</Notice>
    ) : state.phase === "ready" && state.note === "cancelled" ? (
      <p className="text-center text-[14px] text-muted-foreground">已取消，沒有任何變更。</p>
    ) : state.phase === "ready" && state.note === "conflict" ? (
      <Notice tone="warning">
        {machineName} 的設定剛被更新。下面已換成最新的內容，請再確認一次。
      </Notice>
    ) : undefined;

  // No chain yet: create it here, then this approval continues (never a dead end).
  if (noChain && phase === "idle")
    return (
      <ChainBootstrap
        eyebrow={`存取請求 · ${inTime(request.expiresAt, now)}失效`}
        purpose={`核准 ${who} 的請求`}
        cancelLabel="稍後再說"
        onReady={() => undefined}
        onCancel={onClose}
      />
    );

  return (
    <Ceremony
      phase={phase}
      eyebrow={`存取請求 · ${inTime(request.expiresAt, now)}失效`}
      hero={
        <FlowHero
          from={{ kind: "person", label: who }}
          to={{ kind: "machine", label: machineName }}
          link={linkLabel(request.permissions)}
          phase={phase}
        />
      }
      title={grantSentence(who, machineName, request.permissions)}
      lead={`「${request.reason}」`}
      meta={
        <DurationChip
          options={allowed}
          value={duration}
          now={now}
          disabled={phase !== "idle"}
          onChange={setDuration}
        />
      }
      technical={prepared && <SignedFingerprint words={prepared.words} notice />}
      notice={notice}
      action={{
        label: state.phase === "error" ? "重新準備" : "用 Passkey 核准",
        icon: state.phase === "error" ? undefined : <PasskeyIcon aria-hidden />,
        disabled: state.phase === "error" ? false : !ready || denying,
        onClick: state.phase === "error" ? signing.retry : signing.sign,
      }}
      quiet={[{ label: "拒絕", onClick: () => void deny(), disabled: denying }]}
      exit={onClose}
      closeLabel="稍後再說"
      waiting={passkeyWaiting(state.phase === "uploading")}
      done={
        denied
          ? {
              tone: "stop",
              title: `已拒絕 ${who} 的請求`,
              line:
                undoLeft > 0
                  ? `${who} 會在 ${undoLeft} 秒後收到通知。`
                  : denied.note
                    ? undefined
                    : `${who} 可以在需要時重新請求。`,
              notice: denied.note && <Notice tone="info">{denied.note}</Notice>,
              quiet:
                undoLeft > 0
                  ? [
                      {
                        label: `復原（${undoLeft} 秒）`,
                        onClick: () => void undo(),
                        disabled: denying,
                      },
                    ]
                  : [],
              onDone: onClose,
            }
          : {
              title: "已核准",
              line: `${who} 可以使用 ${machineName}${finished?.end ? ` ${untilLabel(finished.end, now)}` : "，不會自動結束"}`,
              onDone: onClose,
            }
      }
    >
      {ssh && request.sshAccounts.length > 0 && (
        <Accounts all={request.sshAccounts} chosen={accounts} onChange={setAccounts} />
      )}
      {request.requesterDevice && (
        <DeviceCompare
          device={request.requesterDevice}
          checked={device}
          heading={
            <>
              只限 {who} 的{" "}
              <span className="font-medium text-foreground">{request.requesterDevice.label}</span>
            </>
          }
          hint={`請 ${who} 念出螢幕上的 6 個字，和下面一樣再核准`}
        />
      )}
      {review && review.risks.length > 0 && (
        <ul className="grid gap-1.5 text-left text-[14px] text-warning">
          {review.risks.map((risk) => (
            <li key={risk}>{risk}</li>
          ))}
        </ul>
      )}
      {review && review.also.length > 0 && (
        <section
          aria-label="同一次簽署也會"
          className="grid gap-1 text-[13.5px] text-muted-foreground"
        >
          <p>同一次簽署也會：</p>
          {review.also.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </section>
      )}
    </Ceremony>
  );
}

/** 「4 小時 · 到 20:12 ⌄」: the time, chosen in place (only as long as asked, or shorter). */
function DurationChip({
  options,
  value,
  now,
  disabled,
  onChange,
}: {
  options: Duration[];
  value: Duration;
  now: number;
  disabled: boolean;
  onChange: (value: Duration) => void;
}) {
  const label = (option: Duration) =>
    `${option.label} · ${untilLabel(option.seconds ? now + option.seconds * 1000 : null, now)}`;
  if (options.length < 2) return <p className="text-[15px] text-foreground/80">{label(value)}</p>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`存取時間：${label(value)}。可以改短`}
        className="inline-flex h-10 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-4 text-[15px] font-medium hover:bg-foreground/10 focus-inset disabled:opacity-60"
      >
        {label(value)}
        <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="min-w-56">
        <DropdownMenuRadioGroup
          value={value.value}
          onValueChange={(next) => {
            const option = options.find((item) => item.value === next);
            if (option) onChange(option);
          }}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              className="h-10 rounded-xl text-[14px]"
            >
              {label(option)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The local accounts asked for; the approver may leave some out. */
function Accounts({
  all,
  chosen,
  onChange,
}: {
  all: string[];
  chosen: string[];
  onChange: (next: string[]) => void;
}) {
  if (all.length === 1)
    return (
      <p className="text-[14px] text-muted-foreground">
        登入帳號 <span className="font-mono text-foreground">{all[0]}</span>
      </p>
    );
  return (
    <fieldset className="grid justify-items-center gap-2.5">
      <legend className="mb-2.5 text-[14px] text-muted-foreground">
        可登入的帳號（點一下排除）
      </legend>
      <div className="flex flex-wrap justify-center gap-2">
        {all.map((account) => {
          const on = chosen.includes(account);
          return (
            <button
              key={account}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange(on ? chosen.filter((item) => item !== account) : [...chosen, account])
              }
              className={cn(
                "h-9 rounded-full px-3.5 font-mono text-[13.5px] transition-colors focus-inset",
                on ? "bg-foreground/[0.08] text-foreground" : "text-muted-foreground line-through",
              )}
            >
              {account}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * A device and its six words, compact and centred: subordinate to the sentence, still easy to
 * read aloud. The words are recomputed from the key; a mismatch shows the refusal instead.
 */
export function DeviceCompare({
  device,
  checked,
  heading,
  hint,
}: {
  device: RequesterDevice;
  checked: CheckedDevice | null;
  heading: ReactNode;
  hint: string;
}) {
  return (
    <section aria-label={`${device.label} 的 6 個字`} className="grid justify-items-center gap-3">
      <h2 className="text-[14px] text-muted-foreground">{heading}</h2>
      {checked === null ? (
        // Checking: a small spinner in the words' place, only past 300 ms (DESIGN.md §6.1).
        <PendingIndicator pending label="正在核對裝置" />
      ) : checked.ok ? (
        <>
          <p className="-mt-1 text-[13px] text-pretty text-muted-foreground">{hint}</p>
          <ol
            aria-label={`${device.label} 的金鑰指紋`}
            className="grid grid-cols-3 gap-x-5 gap-y-1.5 font-mono text-[17px]"
          >
            {checked.words.map((word, position) => (
              <li key={position} className="flex items-baseline gap-1.5">
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  {position + 1}
                </span>
                {word}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="text-[13px] text-destructive">裝置指紋對不上，不要核准。</p>
      )}
    </section>
  );
}
