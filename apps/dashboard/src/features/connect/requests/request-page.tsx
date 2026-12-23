import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { errorMessage } from "@/lib/errors";
import { cancelRequest, getMachine, getRequest } from "../api/client";
import type { AccessRequest, RequesterDevice } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { ago, durationLabel, grantEnd, inTime } from "../lib/format";
import { loadMachines, machinesKey } from "../machines/machines-query";
import { ownComputers } from "../machines/shared-access";
import { useNetwork } from "../network/model";
import { STREAM_DOWN_REFRESH_MS, useConnect, useConnectRefresh } from "../lib/query";
import { checkRequesterDevice, type CheckedDevice } from "../signing/requester-device";
import { needsShare, usable, type Usable } from "./answer";
import { repeatDraft } from "./draft";
import { useRequestSheet } from "./request-sheet";
import { ApproveCeremony, DeviceCompare, linkLabel, requestSentence } from "./approve-ceremony";
import { Ceremony, CeremonyRoute } from "@ncku-hsulab/ui/full-screen";
import { FlowHero } from "@/features/connect/lib/ceremony-hero";

/**
 * One access request (/connect/requests/<id>): the push and email target, as a ceremony in
 * every state. For who approves it is `ApproveCeremony` (review, both signatures, what is left,
 * 拒絕 with 復原); the rest are calm read-only endings, and the requester's own pending
 * request shows the six words to read to the approver. An approved one says 「可以使用」 only when
 * something is open to the requester.
 */
export function RequestPage(props: { id: string; nav: ConnectNav }) {
  return (
    <CeremonyRoute>
      <RequestFlow {...props} />
    </CeremonyRoute>
  );
}

function RequestFlow({ id, nav }: { id: string; nav: ConnectNav }) {
  const [found, reload] = useConnect(["request", id], (signal) => getRequest(id, signal), {
    fallbackMs: STREAM_DOWN_REFRESH_MS,
  });
  // Back where the person came from (the inbox, a machine); from a push or an email, to the list
  // it belongs to.
  const sent = found.status === "ready" && found.value !== null && !found.value.incoming;
  const back = () =>
    nav.back(sent ? { name: "requests", box: "outgoing" } : { name: "machines", scope: "mine" });
  if (found.status !== "ready")
    return (
      <Ceremony
        phase="idle"
        eyebrow="存取請求"
        title={
          found.status === "error" ? (
            "暫時無法載入這個請求"
          ) : (
            <PendingIndicator pending label="正在載入請求" />
          )
        }
        lead={found.status === "error" ? found.message : undefined}
        action={
          found.status === "error"
            ? { label: "再試一次", onClick: reload }
            : { label: "返回", onClick: back }
        }
        exit={back}
        closeLabel="返回"
      />
    );
  if (!found.value)
    return (
      <Ceremony
        phase="done"
        eyebrow="存取請求"
        title="找不到這個請求"
        done={{
          tone: "quiet",
          title: "找不到這個請求",
          line: "它可能已過期超過 30 天，或不是給你的。",
          onDone: back,
        }}
      />
    );
  return (
    <RequestView
      request={found.value.request}
      incoming={found.value.incoming}
      nav={nav}
      onBack={back}
    />
  );
}

function RequestView({
  request,
  incoming,
  nav,
  onBack,
}: {
  request: AccessRequest;
  incoming: boolean;
  nav: ConnectNav;
  onBack: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  // A request that expires while the page is open turns read-only in place.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const open = request.status === "PENDING" && Date.parse(request.expiresAt) > now;
  const device = useCheckedDevice(request.requesterDevice);

  // The approver's moment: review, passkey, done; and 拒絕 with 復原.
  if (incoming && (open || request.status === "APPROVED" || request.status === "DENIED"))
    return (
      <ApproveCeremony request={request} device={device} now={now} open={open} onClose={onBack} />
    );
  return (
    <RequestOutcome
      request={request}
      incoming={incoming}
      open={open}
      device={device}
      now={now}
      nav={nav}
      onBack={onBack}
    />
  );
}

/** Every other state: the requester's view, and requests that ended without a decision. */
function RequestOutcome({
  request,
  incoming,
  open,
  device,
  now,
  nav,
  onBack,
}: {
  request: AccessRequest;
  incoming: boolean;
  open: boolean;
  device: CheckedDevice | null;
  now: number;
  nav: ConnectNav;
  onBack: () => void;
}) {
  const refresh = useConnectRefresh();
  const again = useRequestSheet((sent) => nav.replace({ name: "request", id: sent.id }));
  const [busy, setBusy] = useState(false);
  const who = request.requesterName ?? "成員";
  const machineName = request.machineName ?? "機器";
  const decider = request.decidedByName ?? "簽署者";
  const hero = (
    <FlowHero
      from={{ kind: "person", label: "你" }}
      to={{ kind: "machine", label: machineName }}
      link={linkLabel(request.permissions)}
      phase="idle"
    />
  );

  async function cancel() {
    setBusy(true);
    try {
      await cancelRequest(request.id);
      toast.success("已取消請求");
      void refresh();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法取消這個請求。"));
    } finally {
      setBusy(false);
    }
  }

  // Asked only where the answer can say 可以使用: approved and not ended, or SSH shared meanwhile.
  const answered =
    !incoming &&
    (open
      ? needsShare(request)
      : request.status === "APPROVED" &&
        (!request.grantEndsAt || Date.parse(request.grantEndsAt) > now));
  const can = useUsable(request, answered);

  if (open && !incoming && can !== "open")
    return (
      <Ceremony
        phase="idle"
        eyebrow={`你的存取請求 · 等待核准 · ${inTime(request.expiresAt, now)}失效`}
        hero={hero}
        title={requestSentence(machineName, request.permissions)}
        lead={`「${request.reason}」`}
        meta={
          <p className="text-[15px] text-foreground/80">{durationLabel(request.durationSec)}</p>
        }
        action={{ label: "返回", onClick: onBack }}
        quiet={[
          { label: "取消請求", tone: "destructive", disabled: busy, onClick: () => void cancel() },
        ]}
        exit={onBack}
      >
        {request.requesterDevice && !needsShare(request) && (
          <DeviceCompare
            device={request.requesterDevice}
            checked={device}
            heading={
              <>
                從你的{" "}
                <span className="font-medium text-foreground">{request.requesterDevice.label}</span>{" "}
                使用
              </>
            }
            hint="核准的人會請你念出這 6 個字"
          />
        )}
      </Ceremony>
    );

  const ending = outcome(request, { incoming, who, machineName, decider, can, now });
  const next = open ? "open" : nextStep(request, incoming, now);
  const quiet =
    next === "open" && can === "computer"
      ? [
          {
            label: "我的電腦",
            onClick: () => nav.replace({ name: "machines", scope: "mine" }),
          },
        ]
      : next === "open"
        ? [
            {
              label: `前往 ${machineName}`,
              onClick: () =>
                nav.replace({ name: "machine", machine: machineName, page: "overview" }),
            },
          ]
        : next === "again"
          ? [
              {
                label: "重新請求",
                onClick: () =>
                  again.ask({ id: request.machineId, name: machineName }, repeatDraft(request)),
              },
            ]
          : [];
  return (
    <>
      <Ceremony
        phase="done"
        eyebrow={incoming ? "存取請求" : "你的存取請求"}
        title={ending.title}
        lead={`「${request.reason}」`}
        done={{ ...ending, quiet, onDone: onBack }}
      />
      {again.sheet}
    </>
  );
}

/**
 * Where the requester goes from an answered request: to the machine while the access lasts, else
 * to asking again. Null for the approver, and when the machine is gone. Pure, for tests.
 */
export function nextStep(
  request: Pick<AccessRequest, "status" | "grantEndsAt" | "machineName">,
  incoming: boolean,
  now = Date.now(),
): "open" | "again" | null {
  if (incoming || !request.machineName) return null;
  if (request.status !== "APPROVED") return "again";
  return request.grantEndsAt === null || Date.parse(request.grantEndsAt) > now ? "open" : "again";
}

/** The ending of a request that is no longer open, in one title and one line. Pure, for tests. */
export function outcome(
  request: Pick<AccessRequest, "status" | "decidedAt" | "grantEndsAt" | "expiresAt">,
  {
    incoming,
    who,
    machineName,
    decider,
    can = "unknown",
    now = Date.now(),
  }: {
    incoming: boolean;
    who: string;
    machineName: string;
    decider: string;
    /** What works for the requester; only 「open」 says so. */
    can?: Usable;
    now?: number;
  },
): { title: string; line: string; tone: "good" | "pending" | "quiet" | "stop" } {
  const when = request.decidedAt ? ` · ${ago(request.decidedAt, now)}` : "";
  switch (request.status) {
    case "PENDING":
      // Answered with a share while the request itself is still open.
      return { tone: "good", title: `可以使用 ${machineName} 了`, line: "對方已用分享開放。" };
    case "APPROVED": {
      const title =
        can === "share"
          ? "已核准，SSH 還不能用"
          : can === "waiting" || can === "computer"
            ? "已核准，還不能連線"
            : can === "open"
              ? `可以使用 ${machineName} 了`
              : "已核准";
      const line =
        can === "share"
          ? `請 ${decider} 用「分享」開放 SSH。`
          : can === "waiting"
            ? `等 ${decider} 完成最後一步。`
            : can === "computer"
              ? "先讓要使用的電腦加入 Connect，並決定誰可以連線。"
              : `由 ${decider} 核准${when}。${grantEnd(request.grantEndsAt, now)}`;
      return {
        tone: can === "open" ? "good" : can === "unknown" ? "quiet" : "pending",
        title,
        line,
      };
    }
    case "DENIED":
      return {
        tone: "stop",
        title: incoming ? `已拒絕 ${who} 的請求` : "這個請求沒有被核准",
        line: incoming
          ? `由 ${decider} 拒絕${when}。`
          : `${decider} 沒有核准${when}。可以先和對方確認，再重新請求。`,
      };
    case "CANCELLED":
      return {
        tone: "quiet",
        title: "請求已取消",
        line: incoming ? `${who} 取消了這個請求${when}。` : `你取消了這個請求${when}。`,
      };
    default:
      return {
        tone: "quiet",
        title: "請求已過期",
        line: incoming
          ? `沒有在期限內處理。${who} 可以重新請求。`
          : "沒有人在期限內處理。可以重新請求。",
      };
  }
}

/** What works for the requester now; "unknown" until everything needed is read. */
function useUsable(request: AccessRequest, enabled: boolean): Usable {
  const [machine] = useConnect(
    ["machine", request.machineId],
    (signal) => getMachine(request.machineId, signal),
    { enabled, fallbackMs: STREAM_DOWN_REFRESH_MS },
  );
  const [machines] = useConnect(machinesKey("mine"), loadMachines("mine"), { enabled });
  const [network] = useNetwork({ enabled });
  const key = request.requesterDevice?.keyId ?? null;
  const [computer] = useConnect(["own-computer", key], (signal) => ownComputer(key, signal), {
    enabled: enabled && !needsShare(request),
  });
  if (!enabled) return "unknown";
  return usable(request, {
    machine: machine.status === "ready" ? machine.value : null,
    machines: machines.status === "ready" ? machines.value.items : null,
    network: network.status === "ready" ? network.value : null,
    computer: computer.status === "ready" ? computer.value : undefined,
  });
}

/** Which of the viewer's computers has this machine key. */
async function ownComputer(keyId: string | null, signal: AbortSignal): Promise<string | null> {
  if (!keyId) return null;
  const { items } = await loadMachines("mine")(signal);
  const own = await Promise.all(ownComputers(items).map((item) => getMachine(item.id, signal)));
  return own.find((machine) => machine.machineKeyId === keyId)?.id ?? null;
}

/** The requester's device checked against its public key; null while computing. */
function useCheckedDevice(device: RequesterDevice | null): CheckedDevice | null {
  const [checked, setChecked] = useState<CheckedDevice | null>(null);
  const publicKey = device?.publicKey;
  const keyId = device?.keyId;
  const words = device?.words;
  useEffect(() => {
    if (!device) return;
    let live = true;
    void checkRequesterDevice(device).then(
      (result) => live && setChecked(result),
      () => live && setChecked({ ok: false, reason: "key" }),
    );
    return () => void (live = false);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the object is rebuilt on each refetch
  }, [publicKey, keyId, words]);
  return checked;
}
