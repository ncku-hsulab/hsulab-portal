import { CheckCircle2, Loader2, MailX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/app/components/brand-mark";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { confirmEmailLink, previewEmailLink, type LinkPreview } from "./client";

type State =
  | { name: "loading" }
  | { name: "ready"; preview: LinkPreview }
  | { name: "done"; email: string }
  | { name: "failed"; message: string };

/** The link's token, read from the fragment (never sent to a server or kept in history). */
function takeToken(): string | null {
  const token = window.location.hash.slice(1);
  if (window.location.hash)
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

/**
 * /email-change#token, opened from the link an administrator's request mailed to the new
 * address. Opening it only shows what would change; the change needs the button (a POST).
 * Works signed in or not: the token is the credential.
 */
export function EmailChangeConfirmPage() {
  const token = useRef<string | null>(null);
  const [state, setState] = useState<State>({ name: "loading" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Strict mode runs effects twice; the fragment is read once.
    token.current ??= takeToken();
    const current = token.current;
    if (!current) {
      setState({ name: "failed", message: "連結不完整。請從信中重新開啟完整的連結。" });
      return;
    }
    const controller = new AbortController();
    previewEmailLink(current)
      .then((preview) => !controller.signal.aborted && setState({ name: "ready", preview }))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setState({ name: "failed", message: errorMessage(failure, "暫時無法讀取這個連結。") });
      });
    return () => controller.abort();
  }, []);

  async function confirm() {
    if (!token.current) return;
    setBusy(true);
    try {
      setState({ name: "done", email: await confirmEmailLink(token.current) });
    } catch (failure) {
      setState({
        name: "failed",
        message: errorMessage(failure, "暫時無法完成變更，請稍後再試。"),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="w-full max-w-sm text-center">
        <BrandMark className="mx-auto size-11" />
        {state.name === "loading" && (
          <output className="mt-8 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            正在讀取連結…
          </output>
        )}
        {state.name === "ready" && (
          <>
            <h1 className="mt-6 text-[22px] font-semibold tracking-tight">確認新的 email</h1>
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              管理員要把 HsuLab 帳號{" "}
              <span className="font-medium text-foreground">@{state.preview.username}</span> 的
              email 改成
            </p>
            <p className="mt-2 text-[17px] font-medium wrap-anywhere">{state.preview.email}</p>
            <Button
              className="mt-8 h-12 w-full rounded-full text-[15px]"
              disabled={busy}
              onClick={() => void confirm()}
            >
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              確認變更
            </Button>
            <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
              若這不是你的帳號，關閉此頁即可，帳號不會變更。
            </p>
          </>
        )}
        {state.name === "done" && (
          <output className="block">
            <CheckCircle2 className="mx-auto mt-6 size-8 text-success" aria-hidden />
            <h1 className="mt-3 text-[22px] font-semibold tracking-tight">Email 已更新</h1>
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              之後的登入驗證碼與通知會寄到 <span className="text-foreground">{state.email}</span>
              。所有裝置上的登入已結束，請用新地址重新登入；原本的地址已收到通知。
            </p>
            <Button asChild variant="ghost" className="mt-6 rounded-full">
              <a href="/">前往單一入口</a>
            </Button>
          </output>
        )}
        {state.name === "failed" && (
          <div role="alert">
            <MailX className="mx-auto mt-6 size-8 text-muted-foreground" aria-hidden />
            <h1 className="mt-3 text-[20px] font-semibold tracking-tight">無法確認</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
              {state.message}
            </p>
            <Button asChild variant="ghost" className="mt-6 rounded-full">
              <a href="/">前往單一入口</a>
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
