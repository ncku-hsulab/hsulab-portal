import { History, Loader2, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { Button } from "@/components/ui/button";
import {
  loadRouteHistory,
  revertAppRoute,
  routeSuffixes,
  suffixOf,
  type AppRoute,
  type AppRoutesOverview,
  type RouteRevision,
  type RouteSnapshot,
} from "../client";
import { recordSave } from "../lib/route-saves";
import { widening, wideningText } from "../lib/widening";
import { accessMeta, ingressLabel, roleNames, routeErrorMessage, upstreamText } from "./shared";

const sourceLabel: Record<RouteRevision["source"], string> = {
  WEB: "網頁",
  CLI: "CLI",
  LEASE: "租約",
  REVERT: "復原",
  SYSTEM: "系統",
  MIGRATION: "升級",
  MACHINE: "HsuLab Connect",
};

export const snapshotFieldLabel: Record<string, string> = {
  name: "名稱",
  hostnameLabel: "網址",
  ingress: "入口方式",
  upstream: "目的服務",
  machine: "目的服務（機器）",
  enabled: "狀態",
  access: "誰可以開啟",
  accessRoles: "可開啟的角色",
  sourceAllowlist: "來源 IP 限制",
  listed: "顯示在入口",
  directoryRoles: "入口可見範圍",
  category: "類別",
  rules: "路徑規則",
  tokenHeader: "權杖標頭",
};

/** One field of a saved version as short text, e.g. 「目的服務 http://10.70.0.5:8080」. */
function fieldText(
  field: string,
  snapshot: RouteSnapshot,
  data: Pick<AppRoutesOverview, "roles" | "suffix" | "internalSuffix">,
): string {
  switch (field) {
    case "hostnameLabel":
      return `${snapshot.hostnameLabel}.${suffixOf(routeSuffixes(data), snapshot.ingress)}`;
    case "ingress":
      return ingressLabel[snapshot.ingress];
    case "upstream":
    case "machine":
      return upstreamText(snapshot);
    case "enabled":
      return snapshot.enabled ? "啟用" : "停用";
    case "access":
      return accessMeta[snapshot.access].label;
    case "accessRoles":
      return roleNames(snapshot.accessRoles, data.roles);
    case "directoryRoles":
      return roleNames(snapshot.directoryRoles, data.roles);
    case "sourceAllowlist":
      return snapshot.sourceAllowlist.join("、") || "不限制";
    case "listed":
      return snapshot.listed ? "顯示" : "不顯示";
    case "rules":
      return snapshot.rules.length ? `${snapshot.rules.length} 條` : "無";
    case "tokenHeader":
      return snapshot.tokenHeader ?? "Authorization";
    case "name":
      return snapshot.name;
    case "category":
      return snapshot.category;
    default:
      return "";
  }
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("zh-Hant-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * 變更紀錄: the route's saved versions, newest first, each with what it changed and who saved
 * it. 「還原成這個版本」 puts back what later versions changed, as a new change (widening
 * ones are confirmed first, like any edit).
 */
export function HistorySheet({
  data,
  route,
  open,
  onOpenChange,
}: {
  data: AppRoutesOverview;
  route: AppRoute;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [revisions, setRevisions] = useState<RouteRevision[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<RouteRevision | null>(null);
  // What the confirm dialog shows; kept while it closes so the text does not blank out.
  const [asked, setAsked] = useState<RouteRevision | null>(null);

  useEffect(() => {
    if (!open) return;
    const stop = new AbortController();
    loadRouteHistory(route.id, stop.signal)
      .then((page) => {
        setFailed("");
        setRevisions(page.revisions);
        setNext(page.nextCursor);
      })
      .catch((failure: unknown) => {
        if (!stop.signal.aborted) setFailed(routeErrorMessage(failure, "暫時無法讀取變更紀錄。"));
      });
    return () => stop.abort();
  }, [open, route.id, route.revision]);

  async function more() {
    if (next === null) return;
    const page = await loadRouteHistory(route.id, new AbortController().signal, next).catch(
      () => null,
    );
    if (!page) return;
    setRevisions((current) => [...(current ?? []), ...page.revisions]);
    setNext(page.nextCursor);
  }

  async function restore(revision: RouteRevision) {
    setBusy(revision.revision);
    try {
      const saved = await revertAppRoute(route.id, revision.revision, route.revision);
      recordSave({
        routeId: route.id,
        receipt: saved.receipt,
        label: `已還原到第 ${revision.revision} 版`,
        undo:
          saved.receipt.revision > route.revision
            ? {
                kind: "revert",
                toRevision: route.revision,
                expectedRevision: saved.receipt.revision,
              }
            : null,
      });
      onOpenChange(false);
    } catch (failure) {
      toast.error(
        failure instanceof ApiError && failure.code === "route_revision_conflict"
          ? "這條路由剛被修改，請重新開啟變更紀錄再試。"
          : routeErrorMessage(failure, "暫時無法還原。"),
      );
    } finally {
      setBusy(null);
    }
  }

  const host = (snapshot: RouteSnapshot) =>
    `${snapshot.hostnameLabel}.${suffixOf(routeSuffixes(data), snapshot.ingress)}`;
  const reasons = (revision: RouteRevision) =>
    revision.snapshot
      ? widening(
          { ...route, rules: route.rules },
          { ...revision.snapshot, rules: revision.snapshot.rules },
        )
      : [];

  return (
    <>
      <EditSheet
        open={open}
        onOpenChange={onOpenChange}
        title="變更紀錄"
        info="保留最近 50 個版本、最多 180 天。還原會把之後改過的設定改回當時的樣子，並立即生效。"
      >
        {failed ? (
          <p className="text-sm text-destructive">{failed}</p>
        ) : !revisions ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden />
            讀取中…
          </p>
        ) : (
          <ol aria-label="版本" className="grid gap-1">
            {revisions.map((revision) => {
              const current = revision.revision === route.revision;
              const fields = revision.changed.filter((field) => snapshotFieldLabel[field]);
              return (
                <li key={revision.revision} className="rounded-2xl bg-card px-4 py-3">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px] text-muted-foreground">
                    <span className="font-semibold text-foreground">第 {revision.revision} 版</span>
                    {current && <span className="text-success">目前</span>}
                    <span>{when(revision.createdAt)}</span>
                    <span>
                      {revision.actor?.name ?? sourceLabel[revision.source]}
                      {revision.actor && revision.source !== "WEB"
                        ? ` · ${sourceLabel[revision.source]}`
                        : ""}
                    </span>
                  </div>
                  <p className="mt-1 text-[15px] [overflow-wrap:anywhere]">
                    {revision.source === "MIGRATION"
                      ? "開始記錄時的設定"
                      : fields.length === 0
                        ? "建立路由"
                        : fields
                            .map((field) =>
                              revision.snapshot
                                ? `${snapshotFieldLabel[field]}：${fieldText(field, revision.snapshot, data)}`
                                : snapshotFieldLabel[field],
                            )
                            .join("；")}
                  </p>
                  {!current && revision.snapshot && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-ml-3 mt-1 rounded-full"
                      disabled={busy !== null}
                      onClick={() => {
                        if (!reasons(revision).length) return void restore(revision);
                        setAsked(revision);
                        setConfirm(revision);
                      }}
                    >
                      {busy === revision.revision ? (
                        <Loader2 className="motion-safe:animate-spin" aria-hidden />
                      ) : (
                        <RotateCcw aria-hidden />
                      )}
                      還原成這個版本
                    </Button>
                  )}
                </li>
              );
            })}
            {next !== null && (
              <li>
                <Button variant="ghost" className="w-full rounded-2xl" onClick={() => void more()}>
                  <History aria-hidden />
                  更早的版本
                </Button>
              </li>
            )}
          </ol>
        )}
      </EditSheet>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(value) => !value && setConfirm(null)}
        destructive
        busy={busy !== null}
        title={`還原成第 ${asked?.revision ?? ""} 版？`}
        description={
          asked?.snapshot
            ? reasons(asked)
                .map((reason) =>
                  wideningText(reason, { before: route.hostname, after: host(asked.snapshot!) }),
                )
                .join(" ")
            : undefined
        }
        confirmLabel="還原"
        onConfirm={async () => {
          if (confirm) await restore(confirm);
          setConfirm(null);
        }}
      />
    </>
  );
}
