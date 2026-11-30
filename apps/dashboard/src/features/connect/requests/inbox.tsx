import { Inbox } from "lucide-react";
import { DataState, RefreshButton } from "@/components/page-layout";
import { SubHeader } from "@/components/settings-page";
import { StatusText, type StatusTone } from "@/components/status-text";
import { listRequests } from "../api/client";
import type { AccessRequest } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { durationLabel, grantEnd, inTime, permissionLabel } from "../lib/format";
import { useConnect } from "../lib/query";
import { LinkRowItem, LinkTabs, Quiet, Rows } from "../lib/ui";
import { connectPath } from "../views";

export function requestStatus(
  request: AccessRequest,
  now = Date.now(),
): { label: string; tone: StatusTone } {
  if (request.status === "PENDING" && Date.parse(request.expiresAt) <= now)
    return { label: "已過期", tone: "quiet" };
  switch (request.status) {
    case "PENDING":
      return { label: "待核准", tone: "pending" };
    case "APPROVED":
      return { label: "已核准", tone: "good" };
    case "DENIED":
      return { label: "已拒絕", tone: "quiet" };
    case "EXPIRED":
      return { label: "已過期", tone: "quiet" };
    case "CANCELLED":
      return { label: "已取消", tone: "quiet" };
  }
}

/** 「王小明 要求 gpu1 的 SSH（xiaoming）· 4 小時」. */
export function requestTitle(request: AccessRequest, incoming: boolean): string {
  const what = request.permissions
    .filter((value) => value !== "VIEW" || request.permissions.length === 1)
    .map((value) =>
      value === "SSH" && request.sshAccounts.length
        ? `SSH（${request.sshAccounts.join("、")}）`
        : permissionLabel[value],
    )
    .join("、");
  const machine = request.machineName ?? "機器";
  const who = incoming ? `${request.requesterName ?? "成員"} 要求 ` : "";
  return `${who}${machine} 的 ${what} · ${durationLabel(request.durationSec)}`;
}

/** 存取請求 (proposal §2.9): 待我核准 and 我送出的. */
export function RequestsPage({ box, nav }: { box: "incoming" | "outgoing"; nav: ConnectNav }) {
  const [requests, reload] = useConnect(["requests", box], (signal) => listRequests(box, signal), {
    refreshMs: 30_000,
  });
  const incoming = box === "incoming";
  return (
    <>
      <SubHeader
        title="存取請求"
        back="機器"
        onBack={() => nav.back({ name: "machines", scope: "mine" })}
        actions={
          <RefreshButton
            onClick={reload}
            refreshing={requests.status === "ready" && requests.refreshing}
          />
        }
      />
      <LinkTabs
        id="request-box"
        label="請求"
        value={box}
        onChange={(next) => nav.replace({ name: "requests", box: next })}
        tabs={[
          {
            value: "incoming",
            label: "待我核准",
            href: connectPath({ name: "requests", box: "incoming" }),
          },
          {
            value: "outgoing",
            label: "我送出的",
            href: connectPath({ name: "requests", box: "outgoing" }),
          },
        ]}
      />
      {requests.status !== "ready" ? (
        <DataState
          status={requests.status}
          message={requests.status === "error" ? requests.message : undefined}
          onRetry={reload}
        />
      ) : requests.value.length === 0 ? (
        <Quiet title={incoming ? "沒有待核准的請求" : "你還沒有送出請求"}>
          {incoming
            ? "有人請求使用你的機器時，會出現在這裡，也會通知你。"
            : "在「分享給我」的實驗室機器上可以請求存取。"}
        </Quiet>
      ) : (
        <Rows label={incoming ? "待我核准" : "我送出的"}>
          {requests.value.map((request, index) => {
            const status = requestStatus(request);
            const view = { name: "request", id: request.id } as const;
            const pending = status.label === "待核准";
            return (
              <LinkRowItem
                key={request.id}
                index={index}
                href={connectPath(view)}
                onOpen={() => nav.go(view)}
                icon={Inbox}
                title={requestTitle(request, incoming)}
                trailing={
                  !incoming || !pending ? (
                    <StatusText label={status.label} tone={status.tone} />
                  ) : undefined
                }
                meta={
                  <>
                    <span className="line-clamp-1">「{request.reason}」</span>
                    {request.requesterDevice && <span>{request.requesterDevice.label}</span>}
                    {pending && <span>{inTime(request.expiresAt)}過期</span>}
                    {request.status === "APPROVED" && <span>{grantEnd(request.grantEndsAt)}</span>}
                  </>
                }
              />
            );
          })}
        </Rows>
      )}
    </>
  );
}
