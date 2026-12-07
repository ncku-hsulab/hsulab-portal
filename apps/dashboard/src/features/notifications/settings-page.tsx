import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Moon } from "lucide-react";
import { FieldRow, Section, ToggleRow } from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@ncku-hsulab/ui/select";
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
  // The row being saved (`category:channel`, or "quiet"): only it waits (its switch takes no
  // second press; a spinner only past 300 ms). Saves run one after another, so the last answer
  // on screen is the newest.
  const [saving, setSaving] = useState<string | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());

  function save(key: string, input: Parameters<typeof saveNotificationSettings>[0]) {
    setSaving(key);
    queue.current = queue.current.then(async () => {
      try {
        queryClient.setQueryData(settingsKey, await saveNotificationSettings(input));
      } catch (failure) {
        toast.error(errorMessage(failure, "暫時無法儲存通知設定。"));
      } finally {
        setSaving((current) => (current === key ? null : current));
      }
    });
    return queue.current;
  }

  return (
    <PageState
      status={settings.status}
      message={settings.status === "error" ? settings.message : undefined}
      onRetry={reload}
      skeleton={<ListSkeleton variant="toggle" caption groups={3} rows={4} />}
    >
      {settings.status === "ready" && (
        <>
          <Matrix
            settings={settings.value}
            saving={saving}
            onChange={(row, channel, enabled) =>
              void save(`${row.category}:${channel}`, {
                preferences: [{ category: row.category, channel, enabled }],
              })
            }
          />
          <Quiet
            value={settings.value.quietHours}
            saving={saving}
            onChange={(quietHours) => void save("quiet", { quietHours })}
          />
          <PushDevices
            settings={settings.value}
            onChanged={() => void queryClient.invalidateQueries({ queryKey: settingsKey })}
          />
        </>
      )}
    </PageState>
  );
}

/**
 * One section per channel (站內 · Email · 推播), a switch per kind of notification. A kind the
 * channel never carries has no row; one it must carry stays on.
 */
function Matrix({
  settings,
  saving,
  onChange,
}: {
  settings: NotificationSettings;
  saving: string | null;
  onChange: (row: CategoryRow, channel: Channel, enabled: boolean) => void;
}) {
  const required = settings.categories.filter((row) => row.required.includes("email"));
  const info: Record<Channel, string> = {
    inbox: [
      "站內通知會出現在鈴鐺裡。",
      ...settings.categories.map((row) => `${row.label}：${row.hint}。`),
    ].join(" "),
    email: required.length
      ? `${required.map((row) => row.label).join("、")}一律寄 Email，保護帳號安全。`
      : "",
    push: "",
  };
  const footnote: Partial<Record<Channel, string>> = {
    email: !settings.email.available
      ? "伺服器沒有設定寄信，Email 通知暫時不會寄出。"
      : !settings.email.verified
        ? "信箱驗證前，不會寄送 Email 通知。"
        : undefined,
  };
  return columns.map((column) => {
    const rows = settings.categories.filter((row) => !row.unavailable.includes(column.channel));
    if (rows.length === 0) return null;
    return (
      <Section
        key={column.channel}
        caption={column.label}
        info={info[column.channel] || undefined}
        footer={footnote[column.channel]}
      >
        {rows.map((row) => {
          const locked = row.required.includes(column.channel);
          return (
            <ToggleRow
              key={row.category}
              label={row.label}
              detail={locked ? "不能關閉" : undefined}
              checked={row.channels[column.channel]}
              disabled={locked}
              busy={saving === `${row.category}:${column.channel}`}
              onChange={(enabled) => onChange(row, column.channel, enabled)}
            />
          );
        })}
      </Section>
    );
  });
}

function Quiet({
  value,
  saving,
  onChange,
}: {
  value: QuietHours | null;
  saving: string | null;
  onChange: (value: QuietHours | null) => void;
}) {
  const zone = value?.timeZone ?? browserZone();
  // The times grey out only if saving the quiet hours lasts past 300 ms.
  const slow = useDelayedPending(saving === "quiet");
  const set = (patch: Partial<QuietHours>) =>
    onChange({ start: 22 * 60, end: 7 * 60, ...value, timeZone: zone, ...patch });
  return (
    <Section
      caption="勿擾時段"
      info="這段時間的推播會延到結束後才送出；Email 照常寄出。"
      footer={value ? `時區 ${zone}` : undefined}
    >
      <ToggleRow
        icon={Moon}
        label="勿擾時段"
        checked={value !== null}
        busy={saving === "quiet"}
        onChange={(on) => (on ? set({}) : onChange(null))}
      />
      {value && (
        <>
          <FieldRow label="開始">
            <TimeSelect
              label="開始"
              value={value.start}
              disabled={slow}
              exclude={value.end}
              onChange={(start) => set({ start })}
            />
          </FieldRow>
          <FieldRow label="結束">
            <TimeSelect
              label="結束"
              value={value.end}
              disabled={slow}
              exclude={value.start}
              onChange={(end) => set({ end })}
            />
          </FieldRow>
        </>
      )}
    </Section>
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
