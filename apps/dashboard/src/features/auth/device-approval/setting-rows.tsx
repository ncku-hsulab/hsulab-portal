import { useQueryClient } from "@tanstack/react-query";
import { BellRing, Smartphone } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ToggleRow } from "@/components/list";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import {
  approvalSetting,
  setApprovalEnabled,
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
        setting.enabled
          ? "在新裝置登入時，推播到你最近用過的裝置，點選數字並用 Passkey 核准"
          : "新裝置登入一律寄驗證碼"
      }
      info={
        <>
          請求只送到 7 天內用過、開著推播或正開著 Portal 的裝置；2 分鐘後失效，只能使用一次。新裝置要等你點對數字並通過
          Passkey 才會登入。{" "}
          <DocLink topic="account-signin" section="settings" variant="info" />
        </>
      }
      checked={setting.enabled}
      busy={busy}
      onChange={(enabled) => void change(() => reauth(() => setApprovalEnabled(enabled)))}
    />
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
          關閉後，其他裝置登入時不會詢問這台，適合共用或舊的裝置。{" "}
          <DocLink topic="account-signin" section="settings" variant="info" />
        </>
      }
      detail={setting.thisDevice ? "其他裝置登入時會詢問這台" : "這台不會收到登入請求"}
      checked={setting.thisDevice}
      busy={busy}
      onChange={(accepts) => void change(() => setThisDeviceAccepts(accepts))}
    />
  );
}
