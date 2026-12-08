import { UserMinus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { AdminUser } from "@/api/contract";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import { ActionRow, Section } from "@ncku-hsulab/ui/list";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import {
  deleteUser,
  getUserDeletion,
  userDeletionLines,
  type UserDeletion,
} from "../lib/user-deletion";

/**
 * 刪除成員 at the foot of the account's overview: the server's preview first (what goes, what
 * the 管理員 role takes over, what stays), then the hold step and 確認是你本人. Never blocked;
 * one's own account has no delete row.
 */
export function DeleteUser({ user, onDeleted }: { user: AdminUser; onDeleted: () => void }) {
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<UserDeletion | null>(null);
  const reauth = useReauth();

  async function open() {
    setLoading(true);
    try {
      setPreview(await getUserDeletion(user.id));
    } catch (failure) {
      toast.error(errorMessage(failure, "讀不到刪除的影響範圍，請再試一次。"));
    } finally {
      setLoading(false);
    }
  }

  async function remove(): Promise<boolean> {
    try {
      const deleted = await reauth(() => deleteUser(user.id));
      toast.success(
        deleted.nasQueued
          ? `已刪除「${user.displayName}」，NAS 帳號稍後刪除`
          : `已刪除「${user.displayName}」`,
      );
      onDeleted();
      return true;
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法刪除。"));
      return false;
    }
  }

  const lines = preview ? userDeletionLines(preview) : null;
  return (
    <Section label="刪除">
      <ActionRow
        icon={UserMinus}
        label="刪除成員"
        destructive
        busy={loading}
        onClick={() => void open()}
      />
      {preview && lines && (
        <DeletionReview
          open
          onOpenChange={(next) => !next && setPreview(null)}
          title={`刪除「${preview.user.displayName}」？`}
          removed={lines.removed}
          changed={lines.changed}
          kept={lines.kept}
          hold={lines.hold}
          summary="帳號與上面列出的項目會一起刪除。"
          confirmLabel="刪除成員"
          onDelete={remove}
        >
          {preview.nas && (
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              家目錄先移到管理員的備份資料夾，30 天後清除。
            </p>
          )}
        </DeletionReview>
      )}
    </Section>
  );
}
