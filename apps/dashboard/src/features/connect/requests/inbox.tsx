import { Inbox } from "lucide-react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Button } from "@ncku-hsulab/ui/button";
import { NavigationRow, Section } from "@ncku-hsulab/ui/list";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import type { StatusTone } from "@ncku-hsulab/ui/status-text";
import { listRequests } from "../api/client";
import { AuthorityOffers } from "../handover/offers";
import type { AccessRequest } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { durationLabel, grantEnd, grantWordsFor, inTime, permissionLabel } from "../lib/format";
import { STREAM_DOWN_REFRESH_MS, useConnect } from "../lib/query";
import { PageState, useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";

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
      return { label: "已核准", tone: "quiet" };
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
    fallbackMs: STREAM_DOWN_REFRESH_MS,
  });
  const incoming = box === "incoming";
  const count = useRememberedCount(
    `connect/requests/${box}`,
    requests.status === "ready" ? requests.value.length : undefined,
    3,
  );
  return (
    <>
      {/* The section's header and tabs sit above (ConnectPage); this is the content. */}
      <ListToolbar
        scopes={{
          label: "請求",
          value: box,
          onChange: (next) => nav.replace({ name: "requests", box: next }),
          options: [
            { value: "incoming", label: "待我核准" },
            { value: "outgoing", label: "我送出的" },
          ],
        }}
      />
      {incoming && <AuthorityOffers />}
      <PageState
        status={requests.status}
        message={requests.status === "error" ? requests.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="navigation" rows={count} />}
      >
        {requests.status === "ready" &&
          (requests.value.length === 0 ? (
            <EmptyState
              icon={<Inbox />}
              title={incoming ? "沒有待核准的請求" : "你還沒有送出請求"}
              info={
                incoming
                  ? "有人請求使用你的機器時，會出現在這裡，也會通知你。"
                  : "請求使用一台機器後，會列在這裡。"
              }
              action={
                !incoming && (
                  <Button
                    className="rounded-full"
                    onClick={() => nav.go({ name: "machines", scope: "shared" })}
                  >
                    查看實驗室機器
                  </Button>
                )
              }
            />
          ) : (
            <Section label={incoming ? "待我核准" : "我送出的"}>
              {requests.value.map((request) => {
                const status = requestStatus(request);
                const view = { name: "request", id: request.id } as const;
                const pending = status.label === "待核准";
                return (
                  <NavigationRow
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
                    title={
                      incoming
                        ? `${request.requesterName ?? "成員"} · ${request.machineName ?? "機器"}`
                        : (request.machineName ?? "機器")
                    }
                    subtitle={[
                      `${grantWordsFor(request.permissions)} ${durationLabel(request.durationSec)}`,
                      `「${request.reason}」`,
                      request.requesterDevice?.label,
                      pending && `${inTime(request.expiresAt)}過期`,
                      request.status === "APPROVED" && grantEnd(request.grantEndsAt),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    value={!incoming || !pending ? status.label : undefined}
                    tone={status.tone === "pending" ? "warn" : "muted"}
                    href={nav.href(view)}
                    onNavigate={() => nav.go(view)}
                  />
                );
              })}
            </Section>
          ))}
      </PageState>
    </>
  );
}
