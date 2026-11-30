import { Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DataState, Notice } from "@/components/page-layout";
import { Group, SubHeader } from "@/components/settings-page";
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
import type { AccessRequest, MachineDetail } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { ago, durations, inTime, permissionLabel } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { Quiet } from "../lib/ui";
import { namesFor } from "../machines/machine-screen";
import { absoluteTime } from "../signing/describe";
import { policyTime, versionOf } from "../signing/document";
import { announceApplied } from "../signing/review";
import { SigningSheet } from "../signing/signing-sheet";
import { policyPreparer } from "../signing/use-signing";
import { requestStatus } from "./inbox";

/**
 * One access request (/connect/requests/<id>): the push and email target. Approving is a
 * signature, so it always happens here; 拒絕 also completes from the push action (D4).
 */
export function RequestPage({ id, nav }: { id: string; nav: ConnectNav }) {
  const [found, reload] = useConnect(["request", id], (signal) => getRequest(id, signal), {
    refreshMs: 30_000,
  });
  const back = () => nav.back({ name: "requests", box: "incoming" });
  if (found.status !== "ready")
    return (
      <>
        <SubHeader title="存取請求" back="存取請求" onBack={back} />
        <DataState
          status={found.status}
          message={found.status === "error" ? found.message : undefined}
          onRetry={reload}
        />
      </>
    );
  if (!found.value)
    return (
      <>
        <SubHeader title="存取請求" back="存取請求" onBack={back} />
        <Quiet title="找不到這個請求">它可能已過期超過 30 天，或不是給你的。</Quiet>
      </>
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
  const who = request.requester?.name ?? "成員";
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

  const seconds = allowed.find((option) => option.value === duration)?.seconds ?? null;
  const decided =
    request.status === "APPROVED"
      ? `已由 ${request.decidedBy?.name ?? "簽署者"} 核准${request.decidedAt ? ` · ${ago(request.decidedAt, now)}` : ""}${request.grantExpiresAt ? ` · 到 ${absoluteTime(request.grantExpiresAt)}` : ""}`
      : request.status === "DENIED"
        ? `已由 ${request.decidedBy?.name ?? "簽署者"} 拒絕`
        : request.status === "CANCELLED"
          ? `${incoming ? who : "你"} 已取消`
          : "已過期";

  return (
    <>
      <SubHeader
        title={incoming ? `${who} 要求使用 ${machineName}` : `請求使用 ${machineName}`}
        description={<span className="text-[15px] text-foreground">「{request.reason}」</span>}
        back="存取請求"
        onBack={onBack}
      />
      {!open && (
        <Notice tone={request.status === "APPROVED" ? "success" : "info"} className="mb-6">
          {decided}
        </Notice>
      )}
      <Group title="要求內容">
        <ul className="grid gap-2 px-1 text-[15px]">
          {request.permissions.includes("SSH") && (
            <li>
              SSH{request.sshAccounts.length ? `，以 ${request.sshAccounts.join("、")} 登入` : ""}
            </li>
          )}
          {request.permissions.includes("FORWARD") && <li>使用公開的服務</li>}
          {request.permissions.length === 1 && <li>{permissionLabel.VIEW}</li>}
          {request.requesterDevice && (
            <li className="text-muted-foreground">
              從{incoming ? "他的" : "你的"} {request.requesterDevice.label} 使用（綁定這台裝置）
            </li>
          )}
          {open && (
            <li className="text-[13px] text-muted-foreground">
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
            <Notice tone="warning" className="mb-4">
              這個請求沒有裝置資訊，無法綁定到對方的電腦。可以拒絕，請對方從 CLI 重新請求。
            </Notice>
          ) : (
            !request.requesterChainRootKeyId && (
              // TODO(contract): AccessRequest does not carry the requester's chain root yet.
              <Notice tone="warning" className="mb-4">
                HsuLab Connect 沒有提供對方的簽名鏈，暫時無法核准。可以先拒絕。
              </Notice>
            )
          )}
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="ghost"
              className="h-11 rounded-full"
              disabled={busy}
              onClick={() => void decide("deny")}
            >
              拒絕
            </Button>
            {request.requesterDevice && (
              <Button
                className="h-11 min-w-40 rounded-full"
                disabled={
                  machine.status !== "ready" ||
                  !request.requesterChainRootKeyId ||
                  (request.permissions.includes("SSH") &&
                    request.sshAccounts.length > 0 &&
                    accounts.length === 0)
                }
                onClick={() => setSigning(true)}
              >
                <Lock aria-hidden />
                核准並簽署
              </Button>
            )}
          </div>
          {machine.status === "ready" && request.requesterDevice && (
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
      {!incoming && open && (
        <Button
          variant="ghost"
          className="mt-6 h-11 rounded-full"
          disabled={busy}
          onClick={() => void decide("cancel")}
        >
          取消請求
        </Button>
      )}
    </>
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
      prepare={() =>
        policyPreparer(
          machine.id,
          {
            kind: "add-grant",
            grant: {
              id: crypto.randomUUID(),
              grantee: {
                type: "user",
                id: request.requesterUserId,
                chainRootKeyId: request.requesterChainRootKeyId,
              },
              permissions: request.permissions,
              sshAccounts: request.permissions.includes("SSH") ? accounts : [],
              deviceKey: request.requesterDevice!.keyId,
              expiresAt: seconds ? policyTime(new Date(Date.now() + seconds * 1000)) : undefined,
            },
          },
          {
            ...namesFor(machine),
            person: (grantee) =>
              grantee.id === request.requesterUserId ? who : namesFor(machine).person(grantee),
            device: (keyId) =>
              keyId === request.requesterDevice?.keyId
                ? `他的 ${request.requesterDevice.label}`
                : undefined,
          },
        )
      }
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
