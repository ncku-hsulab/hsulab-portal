import { Laptop } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EditSheet } from "@/components/edit-sheet";
import { ChoiceList, Field, settingsInput } from "@/components/settings-page";
import { Segmented } from "@/components/segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import { createRequest, listDeviceKeys } from "../api/client";
import type { Machine, Permission } from "../api/types";
import { durations, durationSeconds, isAccountName, type DurationValue } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { code } from "../lib/ui";

const MAX_REASON = 280;

/**
 * 請求存取 (proposal §2.9): what, for how long, why, and which of the person's computers will
 * use it. Temporary grants are bound to that device's key (design §1).
 */
export function RequestSheet({
  machine,
  open,
  onOpenChange,
}: {
  machine: Pick<Machine, "id" | "name">;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [forward, setForward] = useState(true);
  const [ssh, setSsh] = useState(false);
  const [accounts, setAccounts] = useState("");
  // Requests default to 4 小時 (design §1); the approver may shorten it.
  const [duration, setDuration] = useState<DurationValue>("14400");
  const [reason, setReason] = useState("");
  const [device, setDevice] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useConnectRefresh();
  const [keys] = useConnect(["device-keys"], listDeviceKeys, { enabled: open });
  const devices =
    keys.status === "ready" ? keys.value.filter((key) => key.kind === "CLI" && !key.revokedAt) : [];
  const chosen = device || devices[0]?.id || "";
  const accountList = accounts
    .split(/[\s,，、]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const accountsValid = accountList.every(isAccountName);
  const valid = (forward || ssh) && reason.trim().length > 0 && Boolean(chosen) && accountsValid;

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const permissions: Permission[] = [
        "VIEW",
        ...(forward ? ["FORWARD" as const] : []),
        ...(ssh ? ["SSH" as const] : []),
      ];
      await createRequest({
        machineId: machine.id,
        permissions,
        sshAccounts: ssh ? accountList : [],
        durationSec: durationSeconds(duration),
        reason: reason.trim(),
        deviceKeyId: chosen,
      });
      toast.success("已送出請求", {
        description: "對方核准後會通知你。24 小時內沒處理會自動過期。",
      });
      void refresh();
      onOpenChange(false);
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法送出請求。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`請求使用 ${machine.name}`}
      submitLabel="送出請求"
      busy={busy}
      disabled={!valid}
      error={error}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-6">
        <fieldset className="m-0 grid gap-1 border-0 p-0">
          <legend className="mb-2 text-[13px] text-muted-foreground">需要</legend>
          <label
            htmlFor="request-forward"
            className="flex min-h-12 cursor-pointer items-center gap-3"
          >
            <Checkbox
              id="request-forward"
              checked={forward}
              onCheckedChange={(value) => setForward(value === true)}
            />
            <span className="text-[15px]">使用服務</span>
          </label>
          <label htmlFor="request-ssh" className="flex min-h-12 cursor-pointer items-center gap-3">
            <Checkbox
              id="request-ssh"
              checked={ssh}
              onCheckedChange={(value) => setSsh(value === true)}
            />
            <span className="text-[15px]">SSH</span>
          </label>
        </fieldset>
        {ssh && (
          <Field id="request-accounts" label="本機帳號（選填）">
            <Input
              id="request-accounts"
              value={accounts}
              onChange={(event) => setAccounts(event.target.value.toLowerCase())}
              placeholder="xiaoming"
              className={settingsInput}
              aria-invalid={!accountsValid || undefined}
            />
            {!accountsValid && (
              <p className="text-[12.5px] text-destructive">
                帳號名稱只能用小寫英文、數字、_ 與 -。
              </p>
            )}
          </Field>
        )}
        <Field label="時間">
          <Segmented
            label="時間"
            value={duration}
            onChange={setDuration}
            options={durations.map((option) => ({ value: option.value, label: option.label }))}
          />
        </Field>
        <Field id="request-reason" label="原因">
          <Textarea
            id="request-reason"
            value={reason}
            maxLength={MAX_REASON}
            onChange={(event) => setReason(event.target.value)}
            placeholder="跑 thesis 實驗，需要 GPU 1"
            className="min-h-24 rounded-xl bg-card text-[15px]"
          />
          <p className="text-right text-[12px] text-muted-foreground tabular-nums">
            {reason.length} / {MAX_REASON}
          </p>
        </Field>
        <Field label="要在哪台電腦使用">
          {keys.status === "ready" && devices.length === 0 ? (
            <p className="text-[13.5px] text-pretty text-muted-foreground">
              先在要使用的電腦執行 <code className={code}>hsulab auth login</code>。
            </p>
          ) : (
            <ChoiceList
              name="request-device"
              value={chosen}
              onChange={setDevice}
              options={devices.map((key) => ({ value: key.id, label: key.label, icon: Laptop }))}
            />
          )}
        </Field>
      </div>
    </EditSheet>
  );
}
