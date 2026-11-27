import { MailCheck } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { Field, SaveBar, settingsInput, SubHeader } from "@/components/settings-page";
import { Input } from "@/components/ui/input";
import { getUserPendingEmail, startUserEmailChange } from "@/features/account/email/client";
import { looksLikeEmail } from "@/features/account/email/email-editor";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";

/**
 * 帳號與角色 › Email: an administrator asks for a new address. The system mails a link there;
 * the change applies only when the recipient confirms it, and the previous address is told.
 */
export function UserEmailSection({ user, back }: { user: AdminUser; back: () => void }) {
  const reauth = useReauth();
  const load = useCallback(
    (signal: AbortSignal) => getUserPendingEmail(user.id, signal),
    [user.id],
  );
  const [pending, reloadPending] = useResource(load, ["admin", "user-email", user.id], true, true);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = value.trim().toLowerCase();
  const waiting = pending.status === "ready" ? pending.value : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !looksLikeEmail(next) || next === user.email) return;
    setBusy(true);
    setError("");
    try {
      const started = await reauth(() => startUserEmailChange(user.id, next));
      toast.success(`已寄出確認連結到 ${started.email}`, {
        description: "對方確認後才會生效並登出此帳號的所有裝置，連結 24 小時內有效。",
      });
      setValue("");
      reloadPending();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(
          failure instanceof ApiError && failure.code === "delivery_failed"
            ? "確認信暫時寄不出去，請確認地址或稍後再試。"
            : errorMessage(failure, "暫時無法寄出確認連結。"),
        );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <SubHeader
        back={user.displayName}
        onBack={back}
        title="Email"
        info="系統會寄確認連結到新地址，收件人按下確認後才會變更；之後的登入驗證碼、通知與 NAS 帳號都改用新地址；此帳號在所有裝置上會登出，並通知原本的地址。"
      />
      <div className="mb-6 grid gap-1 px-1 text-[15px]">
        <p className="text-[13px] text-muted-foreground">目前</p>
        <p className="wrap-anywhere">{user.email}</p>
      </div>
      {waiting && (
        <div className="mb-6 flex items-start gap-3 rounded-2xl bg-muted/60 px-4 py-3.5 text-[14px]">
          <MailCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p className="min-w-0 leading-relaxed">
            等待 <span className="font-medium wrap-anywhere">{waiting.email}</span> 確認
            <span className="text-muted-foreground">
              ，{formatShortDate(waiting.expiresAt)} 前有效。再寄一次會取代這個連結。
            </span>
          </p>
        </div>
      )}
      <Field id="admin-new-email" label="新的 email">
        <Input
          id="admin-new-email"
          type="email"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          required
          maxLength={254}
          disabled={busy}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setError("");
          }}
          className={settingsInput}
        />
      </Field>
      <SaveBar
        label="寄送確認連結"
        busy={busy}
        disabled={!looksLikeEmail(next) || next === user.email}
        error={error}
      />
    </form>
  );
}
