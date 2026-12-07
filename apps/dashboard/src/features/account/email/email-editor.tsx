import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { FieldRow, insetControl, Section } from "@ncku-hsulab/ui/list";
import { Input } from "@ncku-hsulab/ui/input";
import { OtpInput } from "@/features/auth/components/otp-input";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "../reauth/reauth-context";
import { getMyPendingEmail, startMyEmailChange, verifyMyEmailChange } from "./client";

type Step = { name: "address" } | { name: "code"; email: string };

const sendError = (failure: unknown) =>
  failure instanceof ApiError && failure.code === "delivery_failed"
    ? "信件暫時寄不出去，請確認地址或稍後再試。"
    : errorMessage(failure, "暫時無法寄出驗證碼。");

export const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

/**
 * 我的帳號 › Email: re-verify, type the new address, then the code mailed there. Nothing
 * changes until the code is right; the previous address is then told.
 */
export function EmailEditor({
  open,
  email,
  onClose,
  onChanged,
}: {
  open: boolean;
  email: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const reauth = useReauth();
  const [step, setStep] = useState<Step>({ name: "address" });
  const [value, setValue] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  // send() and verify() refuse a second request at once; fields grey out only past 300 ms.
  const slow = useDelayedPending(busy);
  const [error, setError] = useState("");

  const [previousOpen, setPreviousOpen] = useState(open);
  if (open !== previousOpen) {
    setPreviousOpen(open);
    if (open) {
      setStep({ name: "address" });
      setValue("");
      setCode("");
      setError("");
    }
  }

  // Reopening within ten minutes resumes the code step of this session's request.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    getMyPendingEmail(controller.signal)
      .then((pending) => {
        if (!controller.signal.aborted && pending) setStep({ name: "code", email: pending.email });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [open]);

  // Keyboard and screen-reader users land in the code field when it appears.
  useEffect(() => {
    if (!open || step.name !== "code") return;
    const frame = requestAnimationFrame(() =>
      document.getElementById("account-email-code")?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [open, step.name]);

  async function send(address: string) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const started = await reauth(() => startMyEmailChange(address));
      setCode("");
      setStep({ name: "code", email: started.email });
      return true;
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) setError(sendError(failure));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const changed = await verifyMyEmailChange(code);
      toast.success(`Email 已改為 ${changed}`, {
        description: "其他裝置已登出，並已通知原本的地址。",
      });
      try {
        await onChanged();
      } catch {
        // The change is done; the page shows it on the next load.
      }
      onClose();
    } catch (failure) {
      setCode("");
      setError(
        failure instanceof ApiError && failure.code === "invalid_code"
          ? "驗證碼不正確或已過期，請再試一次或重新寄送。"
          : errorMessage(failure, "暫時無法變更 email。"),
      );
    } finally {
      setBusy(false);
    }
  }

  const next = value.trim().toLowerCase();
  const addressReady = looksLikeEmail(next) && next !== email;
  return (
    <EditSheet
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title="Email"
      info="登入驗證碼與通知都會寄到這個地址。變更需要先確認是你本人，再輸入寄到新地址的驗證碼；完成後其他裝置會登出，並通知原本的地址。"
      description={
        step.name === "address" ? (
          <>
            目前是 <span className="text-foreground">{email}</span>
          </>
        ) : (
          <>
            驗證碼已寄到 <span className="text-foreground">{step.email}</span>，10 分鐘內有效。
          </>
        )
      }
      submitLabel={step.name === "address" ? "寄送驗證碼" : "確認變更"}
      busy={busy}
      disabled={step.name === "address" ? !addressReady : code.length !== 8}
      error={error}
      onSubmit={() => void (step.name === "address" ? send(next) : verify())}
    >
      {step.name === "address" ? (
        <Section label="新的 email">
          <FieldRow id="account-new-email" label="新的 email">
            <Input
              id="account-new-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="off"
              spellCheck={false}
              required
              maxLength={254}
              disabled={slow}
              readOnly={busy}
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setError("");
              }}
              className={insetControl}
            />
          </FieldRow>
        </Section>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          <label htmlFor="account-email-code" className="sr-only">
            8 位數驗證碼
          </label>
          <OtpInput
            id="account-email-code"
            value={code}
            onChange={(next) => {
              setCode(next);
              setError("");
            }}
            disabled={slow}
            invalid={Boolean(error)}
          />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <button
              type="button"
              disabled={slow}
              onClick={() =>
                void send(step.email).then((sent) => sent && toast.success("已重新寄出驗證碼。"))
              }
              className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
            >
              重新寄送
            </button>
            <button
              type="button"
              disabled={slow}
              onClick={() => {
                if (busy) return;
                setValue(step.email);
                setError("");
                setStep({ name: "address" });
              }}
              className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
            >
              改用其他地址
            </button>
          </div>
        </div>
      )}
    </EditSheet>
  );
}
