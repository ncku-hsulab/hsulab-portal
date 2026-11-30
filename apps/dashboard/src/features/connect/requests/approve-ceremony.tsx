import { ChevronDown, Fingerprint, Server } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { InitialAvatar } from "@/components/initial-avatar";
import { Notice } from "@/components/page-layout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { appliedState, approveRequest, denyRequest, getMachine } from "../api/client";
import type { AccessRequest, Permission } from "../api/types";
import { Ceremony, passkeyName, type StagePhase } from "../lib/ceremony-stage";
import { durations, inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { namesFor } from "../machines/machine-screen";
import { policyTime, versionOf } from "../signing/document";
import {
  boundDeviceKey,
  deviceMismatchMessage,
  type CheckedDevice,
} from "../signing/requester-device";
import { policyPreparer, useSigning } from "../signing/use-signing";

/*
 * 核准存取請求 (v2 ceremony, 2026-11-30): who gets what on which machine as one sentence, the
 * time as a chip, the requester's device words to compare, then one Touch ID. The signature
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

/** The link's short label in the hero. */
const linkLabel = (permissions: Permission[]) =>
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
  approvedEnd,
  onClose,
}: {
  request: AccessRequest;
  /** The requester's device, checked against its public key; null while computing. */
  device: CheckedDevice | null;
  now: number;
  /** Set when the request is already approved (a revisit): the done state from the server. */
  approvedEnd?: { end: number | null };
  onClose: () => void;
}) {
  const who = request.requesterName ?? "成員";
  const machineName = request.machineName ?? "機器";
  const refresh = useConnectRefresh();
  const sensor = passkeyName();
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
  const [finished, setFinished] = useState<{ end: number | null } | null>(approvedEnd ?? null);

  const [machine] = useConnect(
    ["machine", request.machineId],
    (signal) => getMachine(request.machineId, signal),
    { enabled: !approvedEnd },
  );
  const ssh = request.permissions.includes("SSH");
  const noAccounts = ssh && request.sshAccounts.length > 0 && accounts.length === 0;
  const blocked = !request.requesterChainRootKeyId
    ? `${who} 還沒有簽名裝置，所以還不能核准。可以先拒絕，請對方執行 hsulab auth login 後重新請求。`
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
      await denyRequest(request.id);
      toast.success(`已拒絕 ${who} 的請求`);
      void refresh();
      onClose();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法拒絕這個請求。"));
      setDenying(false);
    }
  }

  const phase: StagePhase = finished
    ? "done"
    : state.phase === "waiting" || state.phase === "uploading"
      ? "waiting"
      : "idle";
  const ready = state.phase === "ready" && preparedFor === choiceKey && !blocked && !noAccounts;
  const words = device?.ok ? device.words : null;
  const prepared = "prepared" in state ? state.prepared : undefined;
  const review = prepared?.review;

  const notice = blocked ? (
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

  return (
    <Ceremony
      phase={phase}
      eyebrow={`存取請求 · ${inTime(request.expiresAt, now)}失效`}
      hero={
        <AccessHero
          person={who}
          machine={machineName}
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
      technical={
        prepared && (
          <>
            <p>這次簽署的指紋，之後會出現在你機器的系統通知：</p>
            <p className="font-mono text-[13px] tracking-wide text-foreground/70">
              {prepared.words.join(" ")}
            </p>
          </>
        )
      }
      notice={notice}
      action={{
        label: state.phase === "error" ? "再試一次" : `用 ${sensor} 核准`,
        icon: <Fingerprint aria-hidden />,
        disabled: state.phase === "error" ? false : !ready || denying,
        onClick: state.phase === "error" ? signing.retry : signing.sign,
      }}
      quiet={[
        { label: "拒絕", onClick: () => void deny(), disabled: denying },
        { label: "稍後再說", onClick: onClose },
      ]}
      exit={onClose}
      waiting={{
        title: state.phase === "uploading" ? "正在送出核准…" : "請在裝置上確認",
        hint:
          state.phase === "uploading"
            ? "請稍候，不要關閉這一頁"
            : sensor === "Touch ID"
              ? "把手指放在 Touch ID 上"
              : "依瀏覽器的提示使用 Passkey",
      }}
      done={{
        title: "已核准",
        line: `${who} 可以使用 ${machineName}${finished?.end ? ` ${untilLabel(finished.end, now)}` : "，不會自動結束"}`,
        onDone: onClose,
      }}
    >
      {ssh && request.sshAccounts.length > 0 && (
        <Accounts all={request.sshAccounts} chosen={accounts} onChange={setAccounts} />
      )}
      {request.requesterDevice && (
        <section aria-labelledby="approve-device" className="grid justify-items-center gap-3">
          <h2 id="approve-device" className="text-[14px] text-muted-foreground">
            只限 {who} 的{" "}
            <span className="font-medium text-foreground">{request.requesterDevice.label}</span>
          </h2>
          {words ? (
            <>
              <p className="-mt-1 text-[13px] text-pretty text-muted-foreground">
                請 {who} 念出螢幕上的 6 個字，和下面一樣再核准
              </p>
              <DeviceWords words={words} label={`${request.requesterDevice.label} 的 6 個字`} />
            </>
          ) : (
            !device && <p className="text-[13px] text-muted-foreground">正在核對裝置…</p>
          )}
        </section>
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

/** Who → what: the requester, a quiet link carrying the permission, the machine. */
function AccessHero({
  person,
  machine,
  link,
  phase,
}: {
  person: string;
  machine: string;
  link: string;
  phase: StagePhase;
}) {
  const reduced = Boolean(useReducedMotion());
  return (
    <div aria-hidden className="flex w-full max-w-[22rem] items-start justify-center">
      <figure className="grid w-20 shrink-0 justify-items-center gap-2">
        <InitialAvatar name={person} className="size-14 text-[20px]" />
        <figcaption className="max-w-full truncate text-[13px] text-muted-foreground">
          {person}
        </figcaption>
      </figure>
      <div className="relative mt-7 h-px flex-1">
        <span
          className={cn(
            "absolute inset-0 transition-colors duration-500",
            phase === "done" ? "bg-success" : "bg-foreground/15",
          )}
        />
        {phase === "waiting" && !reduced && (
          <motion.span
            className="absolute top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-primary"
            initial={{ left: "0%", opacity: 0 }}
            animate={{ left: ["0%", "100%"], opacity: [0, 1, 1, 0] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
          />
        )}
        <span className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-background px-2.5 py-0.5 text-[12px] font-medium tracking-wide text-foreground/75 ring-1 ring-foreground/10">
          {link}
        </span>
      </div>
      <figure className="grid w-20 shrink-0 justify-items-center gap-2">
        <span className="grid size-14 place-items-center rounded-2xl bg-foreground/[0.06] text-foreground/80">
          <Server className="size-6" strokeWidth={1.6} />
        </span>
        <figcaption className="max-w-full truncate font-mono text-[13px] text-muted-foreground">
          {machine}
        </figcaption>
      </figure>
    </div>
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
        className="inline-flex h-10 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-4 text-[15px] font-medium hover:bg-foreground/10 focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
      >
        {label(value)}
        <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="min-w-56 rounded-2xl p-1.5">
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
                "h-9 rounded-full px-3.5 font-mono text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-ring",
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

/** The six words, compact and centred: subordinate to the sentence, still easy to read aloud. */
function DeviceWords({ words, label }: { words: string[]; label: string }) {
  return (
    <ol aria-label={label} className="grid grid-cols-3 gap-x-5 gap-y-1.5 font-mono text-[17px]">
      {words.map((word, position) => (
        <li key={position} className="flex items-baseline gap-1.5">
          <span className="text-[11px] text-muted-foreground tabular-nums">{position + 1}</span>
          {word}
        </li>
      ))}
    </ol>
  );
}
