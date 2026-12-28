import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { CheckCircle2, Clock3, Loader2, TriangleAlert, Undo2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { deleteAppRoute, revertAppRoute, type AppRoute, type GatewaySync } from "../client";
import { forgetSave, recordSave, UNDO_MS, useRouteSave, useTicker } from "../lib/route-saves";
import { receiptTarget, syncStatus, withUrlState } from "../lib/sync-status";
import { useRouteUrl } from "../lib/url-state";
import { routeErrorMessage } from "./shared";

/**
 * Inline feedback after a save (it replaces the old 「已儲存」 toast): 「已生效」 once every
 * gateway holds the change (同步中… until then), with 「復原 (10)」 for ten seconds. It stays
 * while a gateway lags, then goes. A URL its machine has yet to allow never reads 已生效.
 */
export function SaveFeedback(props: FeedbackProps) {
  const save = useRouteSave(props.route.id);
  return save && <Feedback {...props} save={save} />;
}

type FeedbackProps = {
  route: Pick<AppRoute, "id" | "hostname" | "enabled" | "machine">;
  sync: GatewaySync;
  /** Undoing a new route deletes it; the page then has to leave. */
  onDeleted?: () => void;
  className?: string;
};

function Feedback({
  route,
  sync,
  onDeleted,
  className,
  save,
}: FeedbackProps & { save: NonNullable<ReturnType<typeof useRouteSave>> }) {
  const url = useRouteUrl(route, sync);
  const ticked = useTicker(true);
  const [busy, setBusy] = useState(false);
  // undo() refuses a second press at once; the button greys out only past 300 ms.
  const slow = useDelayedPending(busy);
  // The ticker may still hold a time from before this save.
  const now = Math.max(ticked, save.at);
  const status = withUrlState(
    syncStatus(sync, receiptTarget(save.receipt, save.at), route.id, now),
    url.state,
  );
  const left = Math.ceil((save.at + UNDO_MS - now) / 1000);
  const canUndo = save.undo !== null && left > 0;
  if (save.notified && (status.state === "applied" || status.state === "syncing")) return null;
  if (!canUndo && ["applied", "unfinished"].includes(status.state) && now - save.at > UNDO_MS)
    return null;

  async function undo() {
    if (!save.undo || busy) return;
    setBusy(true);
    try {
      if (save.undo.kind === "delete") {
        await deleteAppRoute(route.id);
        forgetSave(route.id);
        toast.success(`已復原：${route.hostname} 已刪除`);
        onDeleted?.();
        return;
      }
      const reverted = await revertAppRoute(
        route.id,
        save.undo.toRevision,
        save.undo.expectedRevision,
      );
      recordSave({ routeId: route.id, receipt: reverted.receipt, label: "已復原", undo: null });
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === "route_revision_conflict") {
        toast.error("已有其他變更，請到「活動」還原");
        forgetSave(route.id);
      } else toast.error(routeErrorMessage(failure, "暫時無法復原。"));
    } finally {
      setBusy(false);
    }
  }

  const Icon =
    status.state === "applied"
      ? CheckCircle2
      : status.state === "syncing"
        ? Loader2
        : status.state === "waiting"
          ? Clock3
          : TriangleAlert;
  return (
    <div
      className={cn(
        "flex min-h-11 items-center gap-2.5 text-sm",
        status.tone === "good" ? "text-success" : status.tone === "warn" ? "text-warning" : "",
        className,
      )}
    >
      <Icon
        className={cn("size-4 shrink-0", status.state === "syncing" && "animate-spin")}
        aria-hidden
      />
      <output aria-live="polite" className="min-w-0 flex-1">
        <span className="font-medium">
          {save.label} · {status.label}
        </span>
        {status.state !== "applied" && status.state !== "syncing" && (
          <span className="block text-[12px] opacity-90">{status.hint}</span>
        )}
      </output>
      {canUndo && (
        <button
          type="button"
          onClick={() => void undo()}
          disabled={slow}
          aria-busy={busy || undefined}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 font-semibold text-foreground hover:bg-muted focus-inset disabled:opacity-60"
        >
          <Undo2 className="size-4" aria-hidden />
          復原 ({left})
        </button>
      )}
    </div>
  );
}
