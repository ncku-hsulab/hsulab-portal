import { Laptop } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EditSheet } from "@/components/edit-sheet";
import { CheckRows, ChoiceRows } from "@/components/choice-rows";
import { FieldRow, Section, ValueRow, insetControl } from "@/components/list";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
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
      <Section inset caption="需要">
        <CheckRows
          options={[
            { key: "forward", label: "使用服務" },
            { key: "ssh", label: "SSH" },
          ]}
          value={[...(forward ? ["forward"] : []), ...(ssh ? ["ssh"] : [])]}
          onChange={(next) => {
            setForward(next.includes("forward"));
            setSsh(next.includes("ssh"));
          }}
        />
      </Section>
      <Section inset label="請求內容">
        {ssh && (
          <FieldRow
            id="request-accounts"
            label="本機帳號"
            hint={
              !accountsValid ? (
                <span className="text-destructive">帳號名稱只能用小寫英文、數字、_ 與 -。</span>
              ) : undefined
            }
          >
            <Input
              id="request-accounts"
              value={accounts}
              onChange={(event) => setAccounts(event.target.value.toLowerCase())}
              placeholder="選填，例如 xiaoming"
              className={insetControl}
              aria-invalid={!accountsValid || undefined}
            />
          </FieldRow>
        )}
        <FieldRow
          id="request-reason"
          label="原因"
          stacked
          hint={
            <span className="block text-right tabular-nums">
              {reason.length} / {MAX_REASON}
            </span>
          }
        >
          <Textarea
            id="request-reason"
            value={reason}
            maxLength={MAX_REASON}
            onChange={(event) => setReason(event.target.value)}
            placeholder="跑 thesis 實驗，需要 GPU 1"
            className={cn(insetControl, "h-auto min-h-24 resize-none py-1")}
          />
        </FieldRow>
      </Section>
      <Section inset caption="時間">
        <ChoiceRows
          name="request-duration"
          value={duration}
          onChange={setDuration}
          options={durations.map((option) => ({ value: option.value, label: option.label }))}
        />
      </Section>
      <Section inset caption="要在哪台電腦使用">
        {keys.status === "ready" && devices.length === 0 ? (
          <ValueRow
            label={
              <>
                先在要使用的電腦執行 <code className={code}>hsulab auth login</code>。
              </>
            }
          />
        ) : (
          <ChoiceRows
            name="request-device"
            value={chosen}
            onChange={setDevice}
            options={devices.map((key) => ({ value: key.id, label: key.label, icon: Laptop }))}
          />
        )}
      </Section>
    </EditSheet>
  );
}
