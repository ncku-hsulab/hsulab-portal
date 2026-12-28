import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
import {
  appliedState,
  approveRequest,
  denyRequest,
  getMachine,
  undoDenyRequest,
} from "../api/client";
import { isConnectError } from "../api/request";
import type { AccessRequest, MachineDetail, Permission, RequesterDevice } from "../api/types";
import { ago, durationLabel, durationsWithin, grantEnd, inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { NoSigningDevice } from "../lib/no-signing-device";
import { canSignMesh, notJoined } from "../machines/mesh-read";
import { approveEdit, finishBoundEdit } from "../machines/share";
import { accessSigningIO, type AccessSigningIO } from "../machines/access-sign";
import { endWords, shareable, type AccessRow } from "../machines/access-model";
import { effectivePolicy } from "../machines/reductions";
import { useAccessEdit, useAccessRows, useSharing } from "../machines/use-sharing";
import { useNetwork } from "../network/model";
import { versionOf } from "../signing/document";
import { deviceMismatchMessage, type CheckedDevice } from "../signing/requester-device";
import { Ceremony, type StagePhase } from "@ncku-hsulab/ui/full-screen";
import { FlowHero } from "@/features/connect/lib/ceremony-hero";
import { approvedState, coveredByShare, needsShare } from "./answer";

/*
 * 核准存取請求: who gets what on which machine as one sentence, the time as a chip, the requester's
 * computer and its words to compare. 「檢視並核准」 signs both documents as sharing does, for that
 * computer only and with one end. SSH cannot be bound to a computer (requests/answer.ts): what it
 * gives is chosen in the share form, and the signed share is the approval.
 */

type Duration = { value: string; seconds: number | null; label: string };

/** Connect's answers when a request can no longer be approved. */
const requestOver = ["request_expired", "request_not_pending"];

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
  open,
  onClose,
}: {
  request: AccessRequest;
  /** The requester's device, checked against its public key; null while computing. */
  device: CheckedDevice | null;
  now: number;
  /** Still to decide; otherwise approved or denied already. */
  open: boolean;
  onClose: () => void;
}) {
  const who = request.requesterName ?? "成員";
  const refresh = useConnectRefresh();
  // 拒絕 acts at once; until `undoUntil` it can be taken back (the requester is told after).
  const [answer, setDenied] = useState<{ undoUntil: number | null; note?: string } | null>(null);
  // Also denied by someone else, or from the notification, while this is open.
  const denied = answer ?? (request.status === "DENIED" ? { undoUntil: null } : null);
  const [denying, setDenying] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!denied?.undoUntil) return;
    const timer = window.setInterval(() => setClock(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [denied?.undoUntil]);
  const undoLeft = denied?.undoUntil ? Math.ceil((denied.undoUntil - clock) / 1000) : 0;
  const [machine, retry] = useConnect(
    ["machine", request.machineId],
    (signal) => getMachine(request.machineId, signal),
    { enabled: request.status !== "DENIED" },
  );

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
      await refresh();
      setDenied(null);
    } catch (failure) {
      // Already pending again (undone from another tab): nothing left to undo.
      if (isConnectError(failure) && failure.code === "request_not_denied") {
        await refresh();
        setDenied(null);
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

  if (denied)
    return (
      <Ceremony
        phase="done"
        eyebrow="存取請求"
        hero={<RequestHero request={request} phase="done" />}
        title={`已拒絕 ${who} 的請求`}
        done={{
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
        }}
      />
    );
  if (machine.status !== "ready")
    return (
      <Ceremony
        phase="idle"
        eyebrow="存取請求"
        hero={<RequestHero request={request} />}
        title={askSentence(who, request)}
        lead={`「${request.reason}」`}
        problem={machine.status === "error" ? machine.message : undefined}
        action={
          machine.status === "error"
            ? { label: "再試一次", onClick: retry }
            : { label: "檢視並核准", pending: true, onClick: () => undefined }
        }
        quiet={
          open ? [{ label: "拒絕", onClick: () => void deny(), disabled: denying }] : undefined
        }
        exit={onClose}
        closeLabel="稍後再說"
      />
    );
  return (
    <Decide
      request={request}
      machine={machine.value}
      device={device}
      now={now}
      open={open}
      denying={denying}
      onDeny={() => void deny()}
      onClose={onClose}
    />
  );
}

/** 「王小明 請求用 SSH 登入 gpu1」: what is asked, before it is known what an answer can give. */
const askSentence = (who: string, request: AccessRequest) =>
  requestSentence(request.machineName ?? "機器", request.permissions).replace(/^你/, `${who} `);

function RequestHero({ request, phase = "idle" }: { request: AccessRequest; phase?: StagePhase }) {
  return (
    <FlowHero
      from={{ kind: "person", label: request.requesterName ?? "成員" }}
      to={{ kind: "machine", label: request.machineName ?? "機器" }}
      link={linkLabel(request.permissions)}
      phase={phase}
    />
  );
}

/** The request once the machine is read: still to answer, half answered, or done. */
function Decide({
  request,
  machine,
  device,
  now,
  open,
  denying,
  onDeny,
  onClose,
}: {
  request: AccessRequest;
  machine: MachineDetail;
  device: CheckedDevice | null;
  now: number;
  open: boolean;
  denying: boolean;
  onDeny: () => void;
  onClose: () => void;
}) {
  const who = request.requesterName ?? "成員";
  const computer = request.requesterDevice?.label ?? "一台電腦";
  const shares = useAccessRows(machine);
  const row = shares.rows.find((item) => item.key === `user/${request.requesterUserId}`);
  const signing = useAccessEdit(machine);
  const answering = useAnswer(machine, shares, request, row);
  const [network] = useNetwork();
  // The share made here answers it, also when it was made shorter than asked.
  const [shared, setShared] = useState(false);
  // Signed here: until everything is read again, the page claims neither done nor half done.
  const [signed, setSigned] = useState(false);
  // The policy was uploaded as this request's approval, whatever became of the rest.
  const approved = useRef(false);
  const refresh = useConnectRefresh();

  const { durationSec } = request;
  const within = durationsWithin(durationSec);
  // Never longer than asked, also for a time that is not one of the choices.
  const allowed: Duration[] =
    within.length || durationSec === null
      ? within
      : [{ value: "asked", seconds: durationSec, label: durationLabel(durationSec) }];
  const [duration, setDuration] = useState<Duration>(allowed.at(-1)!);
  const uploadPolicy: AccessSigningIO["uploadPolicy"] = async (machineId, envelope) => {
    // Approved a moment ago, and only the rest failed: what changed since is an ordinary change.
    if (approved.current) return accessSigningIO.uploadPolicy(machineId, envelope);
    await approveRequest(request.id, envelope).catch((failure: unknown) => {
      // It ended, or someone else answered, while this was being signed: nothing is left to sign,
      // and the page says what became of it.
      if (isConnectError(failure) && requestOver.includes(failure.code ?? "")) {
        signing.stop();
        answering.stop();
        toast.error(errorMessage(failure, "這個請求已經結束。"));
        void refresh();
      }
      throw failure;
    });
    approved.current = true;
    return appliedState(machineId, versionOf(envelope.payload));
  };

  const eyebrow = open ? `存取請求 · ${inTime(request.expiresAt, now)}失效` : "存取請求";
  const lead = `「${request.reason}」`;
  const byShare = needsShare(request);
  const signs = canSignMesh(machine);
  const share = () =>
    answering.start({
      // Decided already: the share is finished as it was signed, not merged with the request again.
      decided: !open || approved.current,
      uploadPolicy: open && !approved.current ? uploadPolicy : undefined,
      onDone: () => (approved.current ? setSigned(true) : setShared(true)),
    });
  const elements = (
    <>
      {signing.sheet}
      {answering.element}
    </>
  );
  const done = (title: string, line: string, tone: "good" | "quiet" = "good") => (
    <>
      <Ceremony
        phase="done"
        eyebrow={eyebrow}
        hero={<RequestHero request={request} phase="done" />}
        title={title}
        done={{ tone, title, line, onDone: onClose }}
      />
      {elements}
    </>
  );

  const checking = (
    <>
      <Ceremony
        phase="idle"
        eyebrow={eyebrow}
        hero={<RequestHero request={request} />}
        title={<PendingIndicator pending label="正在確認連線" />}
        exit={onClose}
        closeLabel="關閉"
      />
      {elements}
    </>
  );
  if (open && signed) return checking;
  if (open && byShare && (shared || coveredByShare(request, row)))
    return done(
      `已分享給 ${who}`,
      `不用再核准，這個請求會在 ${inTime(request.expiresAt, now)}過期。`,
    );

  if (!open) {
    const rules = shares.mesh ?? (shares.unproposed ? notJoined : null);
    const state = approvedState(request, machine, rules, row, now);
    const by = [
      `由 ${request.decidedByName ?? "簽署者"} 核准`,
      request.decidedAt && ago(request.decidedAt, now),
    ]
      .filter(Boolean)
      .join(" · ");
    if (shares.loading || (signed && shares.refreshing)) return checking;
    if (state === "rest" || (state === "share" && !shared))
      return (
        <>
          <Ceremony
            phase="idle"
            eyebrow={eyebrow}
            hero={<RequestHero request={request} />}
            title={state === "rest" ? `還差一步，${who} 才能連線` : `${who} 還不能用 SSH 登入`}
            lead={`已核准，但 ${machine.name} 還沒開放${state === "rest" ? "連線" : "登入"}。`}
            action={
              state === "rest"
                ? {
                    label: "完成核准",
                    disabled: !signs,
                    onClick: () =>
                      signing.start({
                        title: "完成核准",
                        quiet: true,
                        edit: () =>
                          finishBoundEdit(
                            [request.grantId!],
                            new Map(device?.ok ? [[`device/${device.keyId}`, computer]] : []),
                          ),
                        onDone: () => setSigned(true),
                      }),
                  }
                : { label: "完成核准", disabled: !signs, onClick: share }
            }
            exit={onClose}
            closeLabel="稍後再說"
          />
          {elements}
        </>
      );
    if (state === "empty")
      return done(
        `已核准 ${who} 的請求`,
        `${machine.name} 還沒有服務。新增後，在這裡完成核准就能連線。`,
        "quiet",
      );
    if (state === "ended") return done(`已核准 ${who} 的請求`, `${by}。存取已經結束。`, "quiet");
    // All services only when the share gives them: the signer may have chosen some.
    const given =
      byShare && !row?.every
        ? request.permissions.filter((item) => item !== "FORWARD")
        : request.permissions;
    // SSH lasts as long as the share that gives it.
    // Never counted from before the approval: the page's clock moves only now and then.
    const at = Math.max(now, Date.parse(request.decidedAt ?? "") || 0);
    const end = byShare && row ? endWords(row.ends, at) : grantEnd(request.grantEndsAt, at);
    return state === "unknown"
      ? done(`已核准 ${who} 的請求`, `${by}。${end}。`, "quiet")
      : done(grantSentence(who, machine.name, given), `${by}。${end}。`);
  }

  const blocked: ReactNode = !request.requesterChainRootKeyId ? (
    <NoSigningDevice name={who} after="開啟後，請對方重新請求。這個請求可以先拒絕。" />
  ) : !signs ? (
    <Notice tone="info">
      {machine.kind === "LAB"
        ? "要由簽署這台機器的管理員核准。"
        : `要由擁有者 ${machine.ownerName ?? ""} 核准。`}
    </Notice>
  ) : byShare ? null : shares.unproposed ? (
    // Signed now, only half of it would go in: the machine cannot get its first rules yet.
    <Notice tone="warning">
      有一筆 SSH 分享還沒選帳號。先到 {machine.name} 的「分享」選好，再核准。
    </Notice>
  ) : !request.requesterDevice ? (
    <Notice tone="warning">請求沒有電腦資訊。拒絕後請對方重新請求。</Notice>
  ) : device && !device.ok ? (
    <Notice tone="warning">{deviceMismatchMessage}</Notice>
  ) : null;
  // A hint only: the name is no proof, and a renamed computer keeps its old one here.
  const joined =
    network.status !== "ready" ||
    network.value.nodes.some(
      (node) => node.kind === "PERSONAL" && node.address && node.name === computer,
    );

  const nothing =
    request.permissions.includes("FORWARD") && !shareable(effectivePolicy(machine).services).length;

  function approve() {
    if (!device?.ok) return;
    signing.start({
      title: "核准請求",
      quiet: true,
      uploadPolicy,
      onDone: () => setSigned(true),
      edit: () =>
        approveEdit(
          {
            id: crypto.randomUUID(),
            grantee: {
              type: "user",
              id: request.requesterUserId,
              chainRootKeyId: request.requesterChainRootKeyId!,
            },
            permissions: request.permissions,
            sshAccounts: [],
            // Computed here from the public key (BE-1), never the ID Connect sent.
            deviceKey: device.keyId,
          },
          { person: who, computer },
          duration.seconds,
        ),
    });
  }

  return (
    <>
      <Ceremony
        phase="idle"
        eyebrow={eyebrow}
        hero={<RequestHero request={request} />}
        title={
          byShare
            ? askSentence(who, request)
            : grantSentence(who, machine.name, request.permissions)
        }
        lead={lead}
        meta={
          byShare ? (
            <p className="text-[15px] text-foreground/80">{shareReason}</p>
          ) : (
            <DurationChip options={allowed} value={duration} now={now} onChange={setDuration} />
          )
        }
        notice={
          blocked ??
          (!byShare && !joined ? (
            <Notice tone="warning">
              找不到已加入 Connect 的 {computer}，核准後可能還不能連線。
            </Notice>
          ) : !byShare && nothing ? (
            <Notice tone="warning">{machine.name} 還沒有服務，新增後對方才能連線。</Notice>
          ) : undefined)
        }
        action={
          byShare
            ? {
                label: "檢視並核准",
                disabled: blocked !== null || denying,
                onClick: share,
              }
            : {
                label: "檢視並核准",
                disabled: blocked !== null || !device?.ok || denying,
                onClick: approve,
              }
        }
        quiet={[{ label: "拒絕", onClick: onDeny, disabled: denying }]}
        exit={onClose}
        closeLabel="稍後再說"
      >
        {!byShare && request.requesterDevice && (
          <DeviceCompare
            device={request.requesterDevice}
            checked={device}
            heading={
              <>
                只限 {who} 的 <span className="font-medium text-foreground">{computer}</span>
              </>
            }
            hint={`請 ${who} 念出螢幕上的 6 個字，和下面一樣再核准`}
          />
        )}
      </Ceremony>
      {elements}
    </>
  );
}

const shareReason = "核准後，對方可用網頁終端機登入，不會開放原生 SSH 連線。";

/** The person's own share with what they ask for added; signed, it is the answer. */
function useAnswer(
  machine: MachineDetail,
  shares: ReturnType<typeof useAccessRows>,
  request: AccessRequest,
  row: AccessRow | undefined,
) {
  const sharing = useSharing(machine, shares);
  return {
    stop: sharing.cancel,
    start: ({
      decided,
      ...how
    }: {
      decided: boolean;
      onDone: () => void;
      uploadPolicy?: AccessSigningIO["uploadPolicy"];
    }) =>
      sharing.open({
        row,
        ...how,
        ask:
          decided && row?.grants.some((grant) => grant.sshAccounts.length)
            ? undefined
            : {
                who: {
                  type: "user",
                  id: request.requesterUserId,
                  chainRootKeyId: request.requesterChainRootKeyId ?? undefined,
                },
                name: request.requesterName ?? "成員",
                forward: request.permissions.includes("FORWARD"),
                ssh: request.permissions.includes("SSH"),
                accounts: request.sshAccounts,
                durationSec: request.durationSec,
              },
      }),
    element: sharing.element,
  };
}

/** 「4 小時 · 到 20:12 ⌄」: the time, chosen in place (only as long as asked, or shorter). */
function DurationChip({
  options,
  value,
  now,
  onChange,
}: {
  options: Duration[];
  value: Duration;
  now: number;
  onChange: (value: Duration) => void;
}) {
  const label = (option: Duration) =>
    `${option.label} · ${untilLabel(option.seconds ? now + option.seconds * 1000 : null, now)}`;
  if (options.length < 2) return <p className="text-[15px] text-foreground/80">{label(value)}</p>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`存取時間：${label(value)}。可以改短`}
        className="inline-flex h-10 items-center gap-1.5 rounded-full bg-foreground/[0.06] px-4 text-[15px] font-medium hover:bg-foreground/10 focus-inset"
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
