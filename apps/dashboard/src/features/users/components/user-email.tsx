import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { Mail, MailCheck } from "lucide-react";
import { useCallback, useId, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { CopyRow, FieldRow, Section, ValueRow, insetControl } from "@ncku-hsulab/ui/list";
import { NavButton, Notice } from "@ncku-hsulab/ui/page-layout";
import { Input } from "@ncku-hsulab/ui/input";
import { getUserPendingEmail, startUserEmailChange } from "@/features/account/email/client";
import { looksLikeEmail } from "@/features/account/email/email-editor";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";

/**
 * A member's Email: an administrator asks for a new address. The system mails a link there;
 * the change applies only when the recipient confirms it, and the previous address is told.
 * `header` draws the page's nav bar with the submit on the title's line.
 */
export function UserEmailSection({
  user,
  header,
}: {
  user: AdminUser;
  header: (submit: ReactNode) => ReactNode;
}) {
  const formId = useId();
  const reauth = useReauth();
  const load = useCallback(
    (signal: AbortSignal) => getUserPendingEmail(user.id, signal),
    [user.id],
  );
  const [pending, reloadPending] = useResource(load, ["admin", "user-email", user.id], true, true);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  // Saving refuses a second request at once; the field greys out only past 300 ms.
  const slow = useDelayedPending(busy);
  const [error, setError] = useState("");
  const next = value.trim().toLowerCase();
  const waiting = pending.status === "ready" ? pending.value : null;
  const disabled = !looksLikeEmail(next) || next === user.email;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      const started = await reauth(() => startUserEmailChange(user.id, next));
      toast.success(`已寄出確認連結到 ${started.email}`, {
        description: "對方確認後才生效，連結 24 小時內有效。",
      });
      setValue("");
      reloadPending();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(
          failure instanceof ApiError && failure.code === "delivery_failed"
            ? "確認信寄不出去，請確認地址後再試。"
            : errorMessage(failure, "暫時無法寄出確認連結，請稍後再試。"),
        );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {header(
        <NavButton type="submit" form={formId} busy={busy} disabled={disabled}>
          寄出
        </NavButton>,
      )}
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      <Section caption="目前">
        <CopyRow icon={Mail} label="Email" value={user.email} />
        {waiting && (
          <ValueRow
            icon={MailCheck}
            label="等待確認"
            detail={`${waiting.email} · ${formatShortDate(waiting.expiresAt)} 前有效`}
          />
        )}
      </Section>
      <form id={formId} onSubmit={(event) => void submit(event)}>
        <Section
          caption="新的 Email"
          info="確認後，登入驗證碼、通知與 NAS 帳號都改用新地址；此帳號在所有裝置上登出，並通知原本的地址。"
          footer={waiting ? "再寄一次會取代等待中的連結。" : "對方按下確認連結後才會變更。"}
        >
          <FieldRow id="admin-new-email" label="Email">
            <Input
              id="admin-new-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              required
              maxLength={254}
              disabled={slow}
              readOnly={busy}
              placeholder="name@example.com"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setError("");
              }}
              className={insetControl}
            />
          </FieldRow>
        </Section>
      </form>
    </>
  );
}
