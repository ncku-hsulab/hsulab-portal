import { Inbox } from "lucide-react";
import { InitialAvatar } from "@/components/initial-avatar";
import { InsetGroup, Row } from "@/components/inset-group";
import { DataState, EmptyState } from "@/components/page-layout";
import type { StatusTone } from "@/components/status-text";
import { listRequests } from "../api/client";
import type { AccessRequest } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { durationLabel, grantEnd, grantWordsFor, inTime, permissionLabel } from "../lib/format";
import { useConnect } from "../lib/query";
import { LinkTabs } from "../lib/ui";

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
      {/* The section's header and tabs sit above (ConnectPage); this is the content. */}
      <div className="sticky top-[var(--sticky-top)] z-10 -mx-4 bg-background/95 px-4 pt-1 backdrop-blur sm:mx-0 sm:px-0">
        <LinkTabs
          id="request-box"
          label="請求"
          value={box}
          onChange={(next) => nav.replace({ name: "requests", box: next })}
          tabs={[
            {
              value: "incoming",
              label: "待我核准",
              href: nav.href({ name: "requests", box: "incoming" }),
            },
            {
              value: "outgoing",
              label: "我送出的",
              href: nav.href({ name: "requests", box: "outgoing" }),
            },
          ]}
        />
      </div>
      {requests.status !== "ready" ? (
        <DataState
          status={requests.status}
          message={requests.status === "error" ? requests.message : undefined}
          onRetry={reload}
        />
      ) : requests.value.length === 0 ? (
        <EmptyState
          icon={<Inbox />}
          title={incoming ? "沒有待核准的請求" : "你還沒有送出請求"}
          description={
            incoming
              ? "有人請求使用你的機器時，會出現在這裡，也會通知你。"
              : "在「分享給我」的實驗室機器上可以請求存取。"
          }
        />
      ) : (
        <InsetGroup label={incoming ? "待我核准" : "我送出的"}>
          {requests.value.map((request) => {
            const status = requestStatus(request);
            const view = { name: "request", id: request.id } as const;
            const pending = status.label === "待核准";
            return (
              <Row
                key={request.id}
                leading={
                  incoming ? (
                    <InitialAvatar
                      name={request.requesterName ?? "?"}
                      className="size-8 text-[13px]"
                    />
                  ) : undefined
                }
                icon={incoming ? undefined : Inbox}
                label={
                  incoming
                    ? `${request.requesterName ?? "成員"} · ${request.machineName ?? "機器"}`
                    : (request.machineName ?? "機器")
                }
                detail={[
                  `${grantWordsFor(request.permissions)} ${durationLabel(request.durationSec)}`,
                  `「${request.reason}」`,
                  request.requesterDevice?.label,
                  pending && `${inTime(request.expiresAt)}過期`,
                  request.status === "APPROVED" && grantEnd(request.grantEndsAt),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                value={!incoming || !pending ? status.label : undefined}
                tone={
                  status.tone === "good" ? "good" : status.tone === "pending" ? "warn" : "muted"
                }
                href={nav.href(view)}
                onNavigate={() => nav.go(view)}
              />
            );
          })}
        </InsetGroup>
      )}
    </>
  );
}
