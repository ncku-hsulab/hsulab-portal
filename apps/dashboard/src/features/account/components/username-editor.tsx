import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { changeUsername } from "@/api/client";
import { Field, SaveBar, settingsInput } from "@/components/settings-page";
import { Input } from "@/components/ui/input";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "../reauth/reauth-context";

/** Shared self-service and administrator editor; the server chooses the authorized target. */
export function UsernameEditor({
  username,
  userId,
  onChanged,
}: {
  username: string;
  userId?: string;
  onChanged: () => void | Promise<void>;
}) {
  const [value, setValue] = useState(username);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const reauth = useReauth();
  const next = value.trim().toLowerCase();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!saved && (!/^[a-z][a-z0-9._-]{2,31}$/.test(next) || next === username))) return;
    setBusy(true);
    setError("");
    try {
      if (!saved) {
        await reauth(() => changeUsername({ username: next, expectedUsername: username }, userId));
        setSaved(true);
        toast.success("已更新使用者名稱");
      }
      try {
        await onChanged();
      } catch {
        setError("使用者名稱已更新，但帳號資料未能重新載入，請稍後重新整理資料。");
      }
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法更新使用者名稱。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Field
        id="account-username"
        label="使用者名稱"
        info="英文字母開頭，3–32 個英數字、點、底線或連字號；儲存為小寫。帳號 ID 與已連結的登入方式保持不變。"
      >
        <Input
          id="account-username"
          required
          minLength={3}
          maxLength={32}
          pattern="[a-zA-Z][a-zA-Z0-9._-]{2,31}"
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          disabled={busy || saved}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className={`${settingsInput} font-mono`}
        />
      </Field>
      <SaveBar
        label={saved ? "重新載入帳號資料" : "儲存使用者名稱"}
        busy={busy}
        disabled={!saved && (next === username || !/^[a-z][a-z0-9._-]{2,31}$/.test(next))}
        error={error}
      />
    </form>
  );
}
