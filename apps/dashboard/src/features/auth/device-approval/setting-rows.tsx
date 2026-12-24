import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { useQueryClient } from "@tanstack/react-query";
import { BellRing, Smartphone } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Section, ToggleRow } from "@ncku-hsulab/ui/list";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import {
  approvalSetting,
  setApprovalEnabled,
  setDeviceAccepts,
  setThisDeviceAccepts,
  type ApprovalSetting,
} from "./api";
import { DocLink } from "@/features/docs/doc-link";

const key = ["account", "device-approval"];

function useSetting() {
  const [setting] = useResource(approvalSetting, key);
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function change(update: () => Promise<ApprovalSetting>) {
    setBusy(true);
    try {
      client.setQueryData(key, await update());
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法變更。"));
    } finally {
      setBusy(false);
    }
  }
  return { setting: setting.status === "ready" ? setting.value : null, busy, change };
}

/** 帳號安全 › 登入方式: 用其他裝置核准登入 for the account (needs a recent sign-in). */
export function DeviceApprovalRow() {
  const { setting, busy, change } = useSetting();
  const reauth = useReauth();
  if (!setting) return null;
  return (
    <ToggleRow
      icon={BellRing}
      label="用其他裝置核准登入"
      detail={
        setting.enabled ? "在最近用過的裝置點選數字，並用 Passkey 核准" : "新裝置登入一律寄驗證碼"
      }
      info={
        <>
          請求會送到 7 天內用過、開著推播或正開著 Portal 的裝置，2 分鐘內有效。{" "}
          <DocLink topic="account-signin" section="settings" variant="info" />
        </>
      }
      checked={setting.enabled}
      busy={busy}
      onChange={(enabled) => void change(() => reauth(() => setApprovalEnabled(enabled)))}
    />
  );
}

/** One device the person may switch: the session id, its name and whether it is asked now. */
export type RequestDevice = { id: string; device: string; accepts: boolean };

/**
 * 登入裝置 › 接收登入請求: the switch for each of the account's other devices. Off applies at
 * once; on widens who can approve a sign-in, so it asks for 確認是你本人 first. Every open page
 * of the account follows through the realtime `sessions` event.
 */
export function OtherDevicesRequestsSection({
  devices,
  onChanged,
}: {
  devices: readonly RequestDevice[];
  onChanged: () => void;
}) {
  const { setting } = useSetting();
  const reauth = useReauth();
  const [busy, setBusy] = useState<string | null>(null);
  // One device at a time: the others take no press at once and grey out only past 300 ms.
  const slow = useDelayedPending(busy !== null);
  if (!setting?.enabled || devices.length === 0) return null;
  async function change(id: string, accepts: boolean) {
    if (busy) return;
    setBusy(id);
    try {
      await (accepts ? reauth(() => setDeviceAccepts(id, true)) : setDeviceAccepts(id, false));
      onChanged();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法變更。"));
    } finally {
      setBusy(null);
    }
  }
  return (
    <Section
      caption="接收登入請求"
      info={
        <>
          新裝置登入時，會詢問開啟的裝置。共用或不再使用的裝置請關閉。{" "}
          <DocLink topic="account-signin" section="settings" variant="info" />
        </>
      }
    >
      {devices.map((device) => (
        <ToggleRow
          key={device.id}
          icon={Smartphone}
          label={device.device}
          checked={device.accepts}
          busy={busy === device.id}
          disabled={slow && busy !== device.id}
          onChange={(accepts) => void change(device.id, accepts)}
        />
      ))}
    </Section>
  );
}

/** 登入裝置 › 這台裝置: whether sign-in requests may come here (a shared or old device). */
export function ThisDeviceRequestsRow() {
  const { setting, busy, change } = useSetting();
  if (!setting?.enabled) return null;
  return (
    <ToggleRow
      icon={Smartphone}
      label="這台接收登入請求"
      info={
        <>
          新裝置登入時，會詢問這台裝置。共用或不再使用的裝置請關閉。{" "}
          <DocLink topic="account-signin" section="settings" variant="info" />
        </>
      }
      checked={setting.thisDevice}
      busy={busy}
      onChange={(accepts) => void change(() => setThisDeviceAccepts(accepts))}
    />
  );
}
