import { Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DataState, Notice } from "@/components/page-layout";
import { Group } from "@/components/settings-page";
import { Segmented } from "@/components/segmented";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  appliedState,
  approveRequest,
  cancelRequest,
  denyRequest,
  getMachine,
  getRequest,
} from "../api/client";
import type { AccessRequest, MachineDetail, RequesterDevice } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { ago, durations, grantEnd, inTime, permissionLabel } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { CeremonyScreen, ceremonyPrimary, ceremonySecondary, ResultMark } from "../lib/ceremony";
import { Words } from "../lib/ui";
import { namesFor } from "../machines/machine-screen";
import { policyTime, versionOf } from "../signing/document";
import {
  boundDeviceKey,
  checkRequesterDevice,
  deviceMismatchMessage,
  type CheckedDevice,
} from "../signing/requester-device";
import { announceApplied } from "../signing/review";
import { SigningSheet } from "../signing/signing-sheet";
import { policyPreparer } from "../signing/use-signing";
import { ApproveCeremony } from "./approve-ceremony";
import { requestStatus } from "./inbox";

/**
 * One access request (/connect/requests/<id>): the push and email target. Approving is a
 * signature, so it always happens here; 拒絕 also completes from the push action (D4).
 */
export function RequestPage({ id, nav }: { id: string; nav: ConnectNav }) {
  const [found, reload] = useConnect(["request", id], (signal) => getRequest(id, signal), {
    refreshMs: 30_000,
  });
  // Back where the person came from (the inbox, a machine); from a push or an email, /connect.
  const back = () => nav.back({ name: "machines", scope: "mine" });
  if (found.status !== "ready")
    return (
      <CeremonyScreen eyebrow="存取請求" title="存取請求" exit={{ label: "關閉", onExit: back }}>
        <DataState
          status={found.status}
          message={found.status === "error" ? found.message : undefined}
          onRetry={reload}
        />
      </CeremonyScreen>
    );
  if (!found.value)
    return (
      <CeremonyScreen
        eyebrow="存取請求"
        title="找不到這個請求"
        lead="它可能已過期超過 30 天，或不是給你的。"
        actions={
          <Button className={ceremonyPrimary} onClick={back}>
            完成
          </Button>
        }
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
  const status = requestStatus(request, now);
  const open = request.status === "PENDING" && Date.parse(request.expiresAt) > now;
  const who = request.requesterName ?? "成員";
  const machineName = request.machineName ?? "機器";
  const [machine] = useConnect(
    ["machine", request.machineId],
    (signal) => getMachine(request.machineId, signal),
    {
      enabled: incoming && open,
    },
  );
  const refresh = useConnectRefresh();
  // The approver may shorten the time and narrow the accounts, never widen them.
  const allowed = durations.filter(
    (option) =>
      request.durationSec === null ||
      (option.seconds !== null && option.seconds <= request.durationSec),
  );
  const [duration, setDuration] = useState<string>(
    allowed.find((option) => option.seconds === request.durationSec)?.value ??
      allowed[allowed.length - 1]?.value ??
      "14400",
  );
  const [accounts, setAccounts] = useState<string[]>(request.sshAccounts);
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const device = useCheckedDevice(request.requesterDevice);

  async function decide(action: "deny" | "cancel") {
    setBusy(true);
    try {
      await (action === "deny" ? denyRequest(request.id) : cancelRequest(request.id));
      toast.success(action === "deny" ? "已拒絕" : "已取消請求");
      void refresh();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法處理這個請求。"));
    } finally {
      setBusy(false);
    }
  }

  // The approver's moment (v2 ceremony): review, passkey, done, on one screen.
  if (incoming && request.requesterDevice && (open || request.status === "APPROVED"))
    return (
      <ApproveCeremony
        request={request}
        device={device}
        now={now}
        approvedEnd={
          open ? undefined : { end: request.grantEndsAt ? Date.parse(request.grantEndsAt) : null }
        }
        onClose={onBack}
      />
    );

  const seconds = allowed.find((option) => option.value === duration)?.seconds ?? null;
  const decided =
    request.status === "APPROVED"
      ? `已由 ${request.decidedByName ?? "簽署者"} 核准${request.decidedAt ? ` · ${ago(request.decidedAt, now)}` : ""}`
      : request.status === "DENIED"
        ? `已由 ${request.decidedByName ?? "簽署者"} 拒絕`
        : request.status === "CANCELLED"
          ? `${incoming ? who : "你"} 已取消`
          : "已過期";

  const canApprove =
    machine.status === "ready" &&
    Boolean(device?.ok) &&
    Boolean(request.requesterChainRootKeyId) &&
    !(
      request.permissions.includes("SSH") &&
      request.sshAccounts.length > 0 &&
      accounts.length === 0
    );
  const title = !open
    ? request.status === "APPROVED"
      ? incoming
        ? `已核准 ${who} 使用 ${machineName}`
        : `可以使用 ${machineName} 了`
      : request.status === "DENIED"
        ? `沒有核准${incoming ? ` ${who} 的請求` : ""}`
        : request.status === "CANCELLED"
          ? "請求已取消"
          : "請求已過期"
    : incoming
      ? `${who} 要求使用 ${machineName}`
      : `請求使用 ${machineName}`;

  return (
    <CeremonyScreen
      eyebrow={!open ? "存取請求" : incoming ? "存取請求 · 待你核准" : "存取請求 · 你送出的"}
      title={
        open ? (
          title
        ) : (
          <>
            <ResultMark tone={request.status === "APPROVED" ? "good" : "quiet"} />
            <span className="block">{title}</span>
          </>
        )
      }
      lead={<span className="text-foreground">「{request.reason}」</span>}
      motionKey={open ? "open" : request.status}
      busy={busy}
      exit={open ? { label: "稍後再說", onExit: onBack } : undefined}
      actions={
        !open ? (
          <Button className={ceremonyPrimary} onClick={onBack}>
            完成
          </Button>
        ) : incoming ? (
          <>
            <Button
              variant="ghost"
              className={ceremonySecondary}
              disabled={busy}
              onClick={() => void decide("deny")}
            >
              拒絕
            </Button>
            {request.requesterDevice && (
              <Button
                className={ceremonyPrimary}
                disabled={busy || !canApprove}
                onClick={() => setSigning(true)}
              >
                <Lock aria-hidden />
                核准並簽署
              </Button>
            )}
          </>
        ) : (
          <Button
            variant="ghost"
            className={cn(ceremonySecondary, "text-destructive hover:text-destructive")}
            disabled={busy}
            onClick={() => void decide("cancel")}
          >
            取消請求
          </Button>
        )
      }
    >
      {!open && <p className="text-[15px] text-muted-foreground">{decided}</p>}
      <Group title="要求內容">
        <ul className="grid gap-2 px-1 text-[16px]">
          {request.permissions.includes("SSH") && (
            <li>
              SSH{request.sshAccounts.length ? `，以 ${request.sshAccounts.join("、")} 登入` : ""}
            </li>
          )}
          {request.permissions.includes("FORWARD") && <li>使用公開的服務</li>}
          {request.permissions.length === 1 && <li>{permissionLabel.VIEW}</li>}
          {request.status === "APPROVED" && <li>{grantEnd(request.grantEndsAt, now)}</li>}
          {open && (
            <li className="text-[13.5px] text-muted-foreground">
              {inTime(request.expiresAt, now)}未處理會自動過期
            </li>
          )}
          {!open && (
            <li>
              <StatusText label={status.label} tone={status.tone} />
            </li>
          )}
        </ul>
      </Group>

      {request.requesterDevice && (
        <DeviceWords
          device={request.requesterDevice}
          checked={device}
          incoming={incoming}
          open={open}
          who={who}
        />
      )}

      {incoming && open && (
        <>
          <Group title="核准的時間">
            <Segmented
              label="核准的時間"
              value={duration}
              onChange={setDuration}
              options={allowed.map((option) => ({ value: option.value, label: option.label }))}
            />
          </Group>
          {request.sshAccounts.length > 1 && (
            <Group title="帳號">
              <div className="flex flex-wrap gap-2 px-1">
                {request.sshAccounts.map((account) => {
                  const on = accounts.includes(account);
                  return (
                    <button
                      key={account}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setAccounts(
                          on ? accounts.filter((item) => item !== account) : [...accounts, account],
                        )
                      }
                      className={cn(
                        "min-h-10 rounded-full px-4 font-mono text-[13.5px] transition-colors",
                        on
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground line-through",
                      )}
                    >
                      {account}
                    </button>
                  );
                })}
              </div>
            </Group>
          )}
          {!request.requesterDevice ? (
            <Notice tone="warning">
              這個請求沒有裝置資訊，無法綁定到對方的電腦。可以拒絕，請對方從 CLI 重新請求。
            </Notice>
          ) : (
            !request.requesterChainRootKeyId && (
              <Notice tone="warning">
                {who} 還沒有簽名裝置，無法核准。可以先拒絕，請對方執行 hsulab auth login
                後重新請求。
              </Notice>
            )
          )}
          {machine.status === "ready" && request.requesterDevice && device?.ok && (
            <ApproveSheet
              open={signing}
              onOpenChange={setSigning}
              machine={machine.value}
              request={request}
              who={who}
              accounts={accounts}
              seconds={seconds}
              onDone={() => {
                void refresh();
                nav.replace({ name: "request", id: request.id });
              }}
            />
          )}
        </>
      )}
    </CeremonyScreen>
  );
}

function ApproveSheet({
  open,
  onOpenChange,
  machine,
  request,
  who,
  accounts,
  seconds,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machine: MachineDetail;
  request: AccessRequest;
  who: string;
  accounts: string[];
  seconds: number | null;
  onDone: () => void;
}) {
  return (
    <SigningSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`核准 ${who} 的請求`}
      machine={machine.name}
      signLabel="核准並簽署"
      showResult={false}
      prepare={() => async () => {
        // Recomputed from the requester's public key right before signing; a mismatch stops
        // here, before the Touch ID prompt.
        const deviceKey = await boundDeviceKey(request.requesterDevice!);
        return policyPreparer(
          machine.id,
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
              sshAccounts: request.permissions.includes("SSH") ? accounts : [],
              deviceKey,
              expiresAt: seconds ? policyTime(new Date(Date.now() + seconds * 1000)) : undefined,
            },
          },
          {
            ...namesFor(machine),
            person: (grantee) =>
              grantee.id === request.requesterUserId ? who : namesFor(machine).person(grantee),
            device: (keyId) =>
              keyId === deviceKey ? `他的 ${request.requesterDevice!.label}` : undefined,
          },
        )();
      }}
      submit={async (envelope) => {
        await approveRequest(request.id, envelope);
        return appliedState(machine.id, versionOf(envelope.payload));
      }}
      onDone={(applied) => {
        announceApplied({ machine: machine.name, applied });
        onDone();
      }}
    />
  );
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

/**
 * The device the grant binds: its name and the six words the requester's terminal shows
 * (`hsulab request`), so the approver compares them before the Touch ID prompt.
 */
export function DeviceWords({
  device,
  checked,
  incoming,
  open,
  who,
}: {
  device: RequesterDevice;
  checked: CheckedDevice | null;
  incoming: boolean;
  open: boolean;
  who: string;
}) {
  const asking = incoming && open;
  return (
    <section aria-labelledby="request-device" className="grid gap-4">
      <div className="grid gap-1">
        <h2 id="request-device" className="text-[15px] font-semibold">
          {asking ? `比對 ${who} 電腦上的 6 個字` : "綁定的裝置"}
        </h2>
        <p className="text-[13.5px] text-pretty text-muted-foreground">
          {asking ? (
            <>
              存取只給 {who} 的 <span className="font-medium text-foreground">{device.label}</span>
              。請對方念出終端機上的 6 個字，一樣再核准。
            </>
          ) : (
            <>
              {incoming ? `${who} 的` : "你的"}{" "}
              <span className="font-medium text-foreground">{device.label}</span>
              {incoming ? "" : "，簽署者會比對這 6 個字"}
            </>
          )}
        </p>
      </div>
      {checked === null ? (
        <DataState status="loading" rows={1} onRetry={() => undefined} />
      ) : checked.ok ? (
        <Words words={checked.words} label={`${device.label} 的金鑰指紋`} />
      ) : (
        <Notice tone="error">{deviceMismatchMessage}</Notice>
      )}
    </section>
  );
}
