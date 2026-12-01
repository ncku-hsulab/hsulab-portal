import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { DataState, Notice } from "@/components/page-layout";
import { TabIntro } from "@/components/tab-intro";
import { Group, SwitchRow } from "@/components/settings-page";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import {
  getNotificationSettings,
  saveNotificationSettings,
  type CategoryRow,
  type Channel,
  type NotificationSettings,
  type QuietHours,
} from "./client";
import { PushDevices } from "./push-devices";

export const settingsKey = ["notifications", "settings"] as const;

const columns: { channel: Channel; label: string }[] = [
  { channel: "inbox", label: "站內" },
  { channel: "email", label: "Email" },
  { channel: "push", label: "推播" },
];

/** Every half hour; the API accepts 15-minute steps. */
const times = Array.from({ length: 48 }, (_, index) => index * 30);
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Taipei";

/** 個人資料 › 通知設定 (a tab of the account section): which channels each kind of notification uses, quiet hours and devices. */
export function NotificationSettingsPage() {
  const queryClient = useQueryClient();
  const [settings, reload] = useResource(getNotificationSettings, settingsKey, false, true);
  const [saving, setSaving] = useState(false);

  async function save(input: Parameters<typeof saveNotificationSettings>[0]) {
    setSaving(true);
    try {
      queryClient.setQueryData(settingsKey, await saveNotificationSettings(input));
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法儲存通知設定。"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <TabIntro>選擇每一類通知要從哪裡收到。站內通知會出現在鈴鐺裡。</TabIntro>
      {settings.status !== "ready" ? (
        <DataState
          status={settings.status}
          message={settings.status === "error" ? settings.message : undefined}
          onRetry={reload}
          rows={4}
        />
      ) : (
        <>
          <Matrix
            settings={settings.value}
            saving={saving}
            onChange={(row, channel, enabled) =>
              void save({ preferences: [{ category: row.category, channel, enabled }] })
            }
          />
          <Quiet
            value={settings.value.quietHours}
            saving={saving}
            onChange={(quietHours) => void save({ quietHours })}
          />
          <PushDevices
            settings={settings.value}
            onChanged={() => void queryClient.invalidateQueries({ queryKey: settingsKey })}
          />
        </>
      )}
    </>
  );
}

function Matrix({
  settings,
  saving,
  onChange,
}: {
  settings: NotificationSettings;
  saving: boolean;
  onChange: (row: CategoryRow, channel: Channel, enabled: boolean) => void;
}) {
  return (
    <Group title="通知方式">
      {!settings.email.available ? (
        <Notice className="mb-3">伺服器目前沒有設定寄信，Email 通知暫時不會寄出。</Notice>
      ) : (
        !settings.email.verified && (
          <Notice tone="warning" className="mb-3">
            信箱尚未驗證，驗證前不會寄送 Email 通知。
          </Notice>
        )
      )}
      <table className="w-full rounded-2xl bg-card">
        <caption className="sr-only">每一類通知的接收方式</caption>
        <thead>
          <tr>
            <th
              scope="col"
              className="px-4 pt-3 pb-1 text-left text-xs font-normal text-muted-foreground"
            >
              類別
            </th>
            {columns.map((column) => (
              <th
                key={column.channel}
                scope="col"
                className="w-12 pt-3 pb-1 text-center text-xs font-normal text-muted-foreground last:pr-2 sm:w-16"
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {settings.categories.map((row) => (
            <tr key={row.category}>
              <th scope="row" className="px-4 py-3 text-left font-normal">
                <span className="block text-[15px] font-medium">{row.label}</span>
                <span className="block text-[13px] text-pretty text-muted-foreground">
                  {row.hint}
                  {row.required.includes("email") && "。Email 一律寄送，保護帳號安全"}
                </span>
              </th>
              {columns.map((column) => {
                const required = row.required.includes(column.channel);
                // Not offered at all (e.g. mail is never copied into an email).
                if (row.unavailable.includes(column.channel))
                  return (
                    <td
                      key={column.channel}
                      className="py-3 text-center align-middle text-muted-foreground last:pr-2"
                    >
                      <span aria-hidden>–</span>
                      <span className="sr-only">{`${row.label}不提供${column.label}`}</span>
                    </td>
                  );
                return (
                  <td key={column.channel} className="py-3 text-center align-middle last:pr-2">
                    <Switch
                      aria-label={`${row.label}：${column.label}${required ? "（不能關閉）" : ""}`}
                      checked={row.channels[column.channel]}
                      disabled={required || saving}
                      onCheckedChange={(enabled) => onChange(row, column.channel, enabled)}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Group>
  );
}

function Quiet({
  value,
  saving,
  onChange,
}: {
  value: QuietHours | null;
  saving: boolean;
  onChange: (value: QuietHours | null) => void;
}) {
  const zone = value?.timeZone ?? browserZone();
  const set = (patch: Partial<QuietHours>) =>
    onChange({ start: 22 * 60, end: 7 * 60, ...value, timeZone: zone, ...patch });
  return (
    <Group title="勿擾時段">
      <div className="rounded-2xl bg-card">
        <SwitchRow
          id="quiet-hours"
          title="勿擾時段"
          hint="這段時間的推播會延到結束後才送出；Email 照常寄出。"
          checked={value !== null}
          disabled={saving}
          onChange={(on) => (on ? set({}) : onChange(null))}
        />
        {value && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pb-4">
            <TimeSelect
              label="開始"
              value={value.start}
              disabled={saving}
              exclude={value.end}
              onChange={(start) => set({ start })}
            />
            <span className="text-sm text-muted-foreground" aria-hidden>
              到
            </span>
            <TimeSelect
              label="結束"
              value={value.end}
              disabled={saving}
              exclude={value.start}
              onChange={(end) => set({ end })}
            />
            <span className="w-full text-[13px] text-muted-foreground">時區：{zone}</span>
          </div>
        )}
      </div>
    </Group>
  );
}

function TimeSelect({
  label,
  value,
  exclude,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  exclude: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  // A saved 15-minute value stays selectable even though the list is half-hourly.
  const options = times.includes(value) ? times : [...times, value].sort((a, b) => a - b);
  return (
    <Select
      value={String(value)}
      disabled={disabled}
      onValueChange={(next) => onChange(Number(next))}
    >
      <SelectTrigger aria-label={label} className="w-28 rounded-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options
          .filter((minutes) => minutes !== exclude)
          .map((minutes) => (
            <SelectItem key={minutes} value={String(minutes)}>
              {clock(minutes)}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}
