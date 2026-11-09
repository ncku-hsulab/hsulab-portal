import type { Tone } from "@/components/status-badge";
import type { AppRoutesOverview } from "../client";

export function gatewayOnline(gateway: AppRoutesOverview["gateways"][number], now = Date.now()) {
  return gateway.online && now - Date.parse(gateway.lastSeenAt) < 120_000;
}

export function gatewayStatus(data: AppRoutesOverview, now = Date.now()) {
  const online = data.gateways.filter((gateway) => gatewayOnline(gateway, now));
  const status = (state: string, label: string, hint: string, tone: Tone) => ({
    state,
    label,
    hint,
    tone,
  });
  if (!data.configured)
    return status("unconfigured", "尚未完成設定", "請先完成路由服務設定，再套用變更。", "warn");
  if (!online.length)
    return status(
      "offline",
      "路由服務未連線",
      "請檢查服務連線；這裡無法確認目前設定是否已載入。",
      "warn",
    );
  if (online.some((gateway) => gateway.lastError))
    return status("error", "路由服務需要檢查", "服務回報異常，請查看服務詳情。", "warn");
  if (!data.published)
    return status("idle", "尚未套用設定", "確認變更後，按「套用」讓設定生效。", "neutral");
  if (online.some((gateway) => gateway.appliedVersion !== data.published!.version)) {
    const delayed = now - Date.parse(data.published.publishedAt) > 60_000;
    return status(
      "applying",
      delayed ? "套用尚未完成" : "等待服務載入",
      delayed
        ? "服務仍未回報新設定，請查看服務詳情；不需重複套用。"
        : "設定已送出，載入結果會自動更新，不需重複套用。",
      "warn",
    );
  }
  return status(
    "applied",
    "設定已套用",
    "路由服務已載入已發布的設定；實際連線可開啟應用確認。",
    "good",
  );
}
