import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Moon } from "lucide-react";
import { FieldRow, InsetGroup, ToggleRow } from "@/components/inset-group";
import { DataState } from "@/components/page-layout";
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
  notificationSettingsKey,
  saveNotificationSettings,
  type CategoryRow,
  type Channel,
  type NotificationSettings,
  type QuietHours,
} from "./client";
import { PushDevices } from "./push-devices";

export const settingsKey = notificationSettingsKey;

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
  const required = settings.categories.filter((row) => row.required.includes("email"));
  return (
    <InsetGroup
      caption="通知方式"
      info={[
        "站內通知會出現在鈴鐺裡。",
        ...settings.categories.map((row) => `${row.label}：${row.hint}。`),
        required.length
          ? `${required.map((row) => row.label).join("、")}一律寄 Email，保護帳號安全。`
          : "",
      ].join(" ")}
      footnote={
        !settings.email.available
          ? "伺服器沒有設定寄信，Email 通知暫時不會寄出。"
          : !settings.email.verified
            ? "信箱驗證前，不會寄送 Email 通知。"
            : undefined
      }
    >
      <li>
        <table className="w-full">
          <caption className="sr-only">每一類通知的接收方式</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className="px-4 pt-3 pb-1 text-left text-[13px] font-normal text-muted-foreground"
              >
                類別
              </th>
              {columns.map((column) => (
                <th
                  key={column.channel}
                  scope="col"
                  className="w-14 pt-3 pb-1 text-center text-[13px] font-normal text-muted-foreground last:pr-2 sm:w-16"
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {settings.categories.map((row) => (
              <tr key={row.category} className="[&+&>*]:border-t [&+&>*]:border-border/80">
                <th scope="row" className="min-h-12 py-3 pl-4 text-left text-[15px] font-normal">
                  {row.label}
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
      </li>
    </InsetGroup>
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
    <InsetGroup
      caption="勿擾時段"
      info="這段時間的推播會延到結束後才送出；Email 照常寄出。"
      footnote={value ? `時區 ${zone}` : undefined}
    >
      <ToggleRow
        icon={Moon}
        label="勿擾時段"
        checked={value !== null}
        busy={saving}
        onChange={(on) => (on ? set({}) : onChange(null))}
      />
      {value && (
        <>
          <FieldRow label="開始">
            <TimeSelect
              label="開始"
              value={value.start}
              disabled={saving}
              exclude={value.end}
              onChange={(start) => set({ start })}
            />
          </FieldRow>
          <FieldRow label="結束">
            <TimeSelect
              label="結束"
              value={value.end}
              disabled={saving}
              exclude={value.start}
              onChange={(end) => set({ end })}
            />
          </FieldRow>
        </>
      )}
    </InsetGroup>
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
      <SelectTrigger
        aria-label={label}
        className="ml-auto w-28 justify-end gap-1.5 border-0 bg-transparent px-0 text-[15px] shadow-none focus-visible:ring-0 dark:bg-transparent"
      >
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
