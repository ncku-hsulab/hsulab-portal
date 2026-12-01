import { Loader2, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { AdminApp } from "@/api/contract";
import { DeletionReview } from "@/components/deletion-review";
import { Group } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { appDeletionLines, deleteApp, getAppDeletion, type AppDeletion } from "./app-deletion";

/**
 * Deleting an entry from its page: the server's preview first (what goes, what stays, and the
 * extra consequences of first-party apps), then the deletion. Never blocked; first-party apps
 * and anything that takes credentials or a served route with it ask for the hold step.
 */
export function DeleteApp({ app, onDeleted }: { app: AdminApp; onDeleted: () => void }) {
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<AppDeletion | null>(null);

  async function open() {
    setLoading(true);
    try {
      setPreview(await getAppDeletion(app.id));
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法讀取刪除的影響範圍。"));
    } finally {
      setLoading(false);
    }
  }

  async function remove(): Promise<boolean> {
    try {
      const { removalPending } = await deleteApp(app.id);
      toast.success(
        removalPending
          ? `已刪除「${app.name}」，閘道將在 30 秒內停止提供它的路由`
          : `已刪除「${app.name}」`,
      );
      onDeleted();
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法刪除。"));
      return false;
    }
  }

  const lines = preview ? appDeletionLines(preview) : null;
  return (
    <Group title="刪除">
      <Button
        variant="ghost"
        className="w-full justify-start rounded-2xl px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
        disabled={loading}
        aria-busy={loading || undefined}
        onClick={() => void open()}
      >
        {loading ? <Loader2 className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
        刪除這個項目
      </Button>
      {preview && lines && (
        <DeletionReview
          open
          onOpenChange={(next) => !next && setPreview(null)}
          title={`刪除「${preview.app.name}」？`}
          removed={lines.removed}
          kept={lines.kept}
          hold={lines.hold}
          summary={
            preview.warnings.length
              ? `「${preview.app.name}」是第一方應用，刪除會影響上面列出的服務。`
              : undefined
          }
          confirmLabel="刪除項目"
          onDelete={remove}
        >
          {preview.warnings.length > 0 && (
            <section aria-label="額外影響" className="grid gap-2 rounded-2xl bg-warning-soft p-4">
              <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-warning">
                <TriangleAlert className="size-4" aria-hidden />
                第一方應用，會影響其他服務
              </h3>
              <ul className="grid gap-1.5 text-[14px] leading-relaxed text-foreground">
                {preview.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </section>
          )}
        </DeletionReview>
      )}
    </Group>
  );
}
