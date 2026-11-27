import { BellRing, Monitor, MoreHorizontal, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { Notice } from "@/components/page-layout";
import { Group } from "@/components/settings-page";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { renameDevice, testDevice, type NotificationSettings, type PushDevice } from "./client";
import {
  currentSubscription,
  enablePushHere,
  pushState,
  PushPermissionError,
  removePushDevice,
  type PushState,
} from "./push";

const isPhone = (label: string) => /iPhone|iPad|Android/.test(label);

/** What this browser can do, in one sentence. */
const stateText: Record<Exclude<PushState, "prompt" | "granted">, string> = {
  unsupported: "這個瀏覽器不支援推播通知。",
  "install-first":
    "在 iPhone 或 iPad 上，請先用 Safari 的「分享 › 加入主畫面」安裝單一入口，再從主畫面開啟並回到這裡開啟推播。",
  denied: "這個瀏覽器已封鎖單一入口的通知。請在瀏覽器的網站設定中允許通知後再試。",
};

/** Push for this browser, and every device that receives this account's push. */
export function PushDevices({
  settings,
  onChanged,
}: {
  settings: NotificationSettings;
  onChanged: () => void;
}) {
  const [state, setState] = useState<PushState>(() => pushState());
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<PushDevice | null>(null);
  const [removing, setRemoving] = useState<PushDevice | null>(null);
  const publicKey = settings.push.publicKey;

  useEffect(() => {
    let current = true;
    void currentSubscription()
      .then((subscription) => current && setHere(subscription?.endpoint ?? null))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [settings.devices]);
  const thisDevice = settings.devices.find((device) => device.endpoint === here) ?? null;

  async function enable() {
    if (!publicKey) return;
    setBusy(true);
    try {
      await enablePushHere(publicKey);
      setHere((await currentSubscription())?.endpoint ?? null);
      toast.success("這個裝置已開啟推播。");
      onChanged();
    } catch (failure) {
      if (failure instanceof PushPermissionError) setState(pushState());
      else toast.error(errorMessage(failure, "暫時無法開啟推播，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  }

  async function test(device: PushDevice) {
    try {
      await testDevice(device.id);
      toast.success(`已送出測試通知到 ${device.label}。`);
    } catch (failure) {
      toast.error(errorMessage(failure, "測試通知沒有送出。"));
      onChanged();
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    try {
      await removePushDevice(removing.id, removing.endpoint);
      if (removing.endpoint === here) setHere(null);
      onChanged();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法移除這個裝置。"));
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  return (
    <Group title="推播裝置">
      {!publicKey ? (
        <Notice>伺服器目前沒有設定推播，暫時只能使用站內通知與 Email。</Notice>
      ) : state === "prompt" || state === "granted" ? (
        !thisDevice && (
          <div className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl bg-card px-4 py-3">
            <BellRing className="size-5 text-muted-foreground" aria-hidden />
            <p className="min-w-0 flex-1 text-sm">這個裝置還沒有開啟推播。</p>
            <Button className="rounded-full" disabled={busy} onClick={() => void enable()}>
              開啟推播
            </Button>
          </div>
        )
      ) : (
        <Notice tone={state === "denied" ? "warning" : "info"} className="mb-3">
          {stateText[state]}
        </Notice>
      )}
      {settings.devices.length > 0 && (
        <ul className="rounded-2xl bg-card">
          {settings.devices.map((device) => {
            const Icon = isPhone(device.label) ? Smartphone : Monitor;
            return (
              <li key={device.id} className="flex items-center gap-3.5 px-4 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="truncate">{device.label}</span>
                    {device.endpoint === here && <StatusBadge label="這個裝置" tone="good" />}
                    {device.failing && <StatusBadge label="最近送不到" tone="warn" />}
                  </p>
                  <p className="truncate text-[13px] text-muted-foreground">
                    {device.lastSuccessAt
                      ? `上次送達 ${formatShortDate(device.lastSuccessAt)}`
                      : `加入於 ${formatShortDate(device.createdAt)}`}
                  </p>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="rounded-full"
                      aria-label={`${device.label} 的操作`}
                    >
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => void test(device)}>
                      送測試通知
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setRenaming(device)}>改名</DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(device)}>
                      移除
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      )}
      <RenameSheet
        key={renaming?.id ?? "closed"}
        device={renaming}
        onClose={() => setRenaming(null)}
        onSaved={() => {
          setRenaming(null);
          onChanged();
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        destructive
        busy={busy}
        onConfirm={() => void remove()}
        title="移除這個裝置？"
        description={
          removing?.endpoint === here
            ? "這個瀏覽器不會再收到推播，之後可以再開啟。"
            : "該裝置不會再收到推播；要再收到，需在該裝置上重新開啟。"
        }
        confirmLabel="移除"
      />
    </Group>
  );
}

function RenameSheet({
  device,
  onClose,
  onSaved,
}: {
  device: PushDevice | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  // Keyed by the device, so each opening starts from its current name.
  const [label, setLabel] = useState(device?.label ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (!device) return;
    setBusy(true);
    setError("");
    try {
      await renameDevice(device.id, label.trim());
      onSaved();
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法改名。"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <EditSheet
      open={device !== null}
      onOpenChange={(open) => !open && onClose()}
      title="裝置名稱"
      description="只用來分辨你的裝置。"
      submitLabel="儲存"
      busy={busy}
      disabled={!label.trim()}
      error={error}
      onSubmit={() => void save()}
    >
      <Label htmlFor="device-label" className="mb-2 block">
        名稱
      </Label>
      <Input
        id="device-label"
        value={label}
        maxLength={100}
        autoComplete="off"
        onChange={(event) => setLabel(event.target.value)}
      />
    </EditSheet>
  );
}
