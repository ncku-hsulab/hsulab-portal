import { ClipboardList, History } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getAudit } from "@/api/client";
import type { AuditEvent } from "@/api/contract";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@ncku-hsulab/ui/lib/format";
import { PageState, useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";

/** What happened to an app, in words (never the raw event key). */
const actionLabels: Record<string, string> = {
  "application.create": "建立",
  "application.update": "修改設定",
  "application.enable": "啟用",
  "application.disable": "停用",
  "application.delete": "刪除",
  "application.icon.update": "更新圖示",
  "application.icon.remove": "移除圖示",
  "application.link.create": "新增連結",
  "application.link.update": "修改連結",
  "application.link.delete": "刪除連結",
  "application.link.reorder": "調整連結順序",
  "application.sso.save": "儲存 SSO 接入設定",
  "application.sso.secret": "查看 client secret",
  "application.sso.rotate": "重新產生憑證",
  "application.sso.revoke": "撤銷登入憑證",
  "auth.saml": "SAML 登入",
};
const outcomeLabels: Record<string, string> = {
  success: "成功",
  failure: "失敗",
  denied: "拒絕",
};

/** One app's events, from the lab-wide audit log; rate-limit bookkeeping is left out. */
export const appEvents = (events: readonly AuditEvent[], appId: string) =>
  events.filter(
    (event) =>
      event.targetType === "application" &&
      event.targetId === appId &&
      actionLabels[event.action] !== undefined,
  );

const PAGE = 50;
/** Audit pages read per 「載入更早的紀錄」 before giving the reader what was found. */
const SCAN = 6;

/**
 * 活動 of an app (管理主控台): its changes, enables, credential views and SAML sign-ins, newest
 * first. The audit log has no per-app filter yet, so this reads the log page by page (a few at
 * a time) and keeps this app's events.
 */
export function EntryActivity({ appId }: { appId: string }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const stop = useRef<AbortController | null>(null);

  async function scan(from: string | undefined) {
    stop.current?.abort();
    const controller = new AbortController();
    stop.current = controller;
    setLoading(true);
    setError("");
    try {
      let next: string | undefined = from;
      let found: AuditEvent[] = [];
      for (let read = 0; read < SCAN; read += 1) {
        const page: AuditEvent[] = await getAudit(next, controller.signal);
        found = [...found, ...appEvents(page.slice(0, PAGE), appId)];
        next = page.length > PAGE ? page[PAGE - 1]!.id : undefined;
        if (!next || found.length >= 10) break;
      }
      if (controller.signal.aborted) return;
      setEvents((current) => (from ? [...current, ...found] : found));
      setCursor(next ?? null);
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(errorMessage(failure, "讀不到稽核紀錄，請再試一次。"));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const count = useRememberedCount(
    `entry-activity/${appId}`,
    cursor === undefined ? undefined : events.length,
    5,
  );

  useEffect(() => {
    void scan(undefined);
    return () => stop.current?.abort();
    // A different app starts over.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [appId]);

  const status =
    error && events.length === 0 ? "error" : cursor === undefined ? "loading" : "ready";
  return (
    <PageState
      status={status}
      message={error || undefined}
      onRetry={() => void scan(undefined)}
      skeleton={<ListSkeleton variant="two-line" rows={count} />}
    >
      {events.length === 0 ? (
        <EmptyState
          icon={<ClipboardList />}
          title={cursor === null ? "沒有紀錄" : "最近沒有紀錄"}
          info={cursor === null ? undefined : "可以往前讀更早的稽核紀錄。"}
        />
      ) : (
        <Section label="活動" footer={error || undefined}>
          {events.map((event) => (
            <ValueRow
              key={event.id}
              label={actionLabels[event.action]}
              detail={`${event.actorName ?? "系統"} · ${formatDate(event.createdAt)}`}
              value={
                event.outcome === "success" ? undefined : (outcomeLabels[event.outcome] ?? "未完成")
              }
              tone="warn"
            />
          ))}
        </Section>
      )}
      {cursor !== null && (
        <Section label="更早的紀錄">
          <ActionRow
            icon={History}
            label="載入更早的紀錄"
            busy={loading}
            onClick={() => void scan(cursor)}
          />
        </Section>
      )}
    </PageState>
  );
}
