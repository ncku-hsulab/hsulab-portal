import { useState } from "react";
import type { AdminApp } from "@/api/contract";
import { ApplicationIcon } from "@/components/application-icon";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type IconActions = {
  onIconUpload: (app: AdminApp, file: File) => Promise<boolean>;
  onIconRemove: (app: AdminApp) => Promise<boolean>;
};

export function ApplicationIconEditor({
  app,
  busy,
  onIconUpload,
  onIconRemove,
}: IconActions & { app: AdminApp; busy: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [confirming, setConfirming] = useState(false);
  const tooLarge = file !== null && file.size > 2 * 1024 * 1024;
  return (
    <section
      aria-labelledby="icon-heading"
      className="grid gap-3 rounded-xl border border-border p-4"
    >
      <div className="flex items-center gap-3">
        <ApplicationIcon app={app} />
        <h3 id="icon-heading" className="text-sm font-medium">
          應用圖示
        </h3>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="application-icon-file">選擇圖片</Label>
        <Input
          key={app.iconId ?? "none"}
          id="application-icon-file"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={busy}
          aria-describedby="icon-file-help"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        <p id="icon-file-help" className="text-xs leading-5 text-muted-foreground">
          靜態 PNG、JPEG 或 WebP，最多 2 MiB／1600 萬像素。維持比例與安全邊距，儲存為 128×128 WebP。
        </p>
        {tooLarge && (
          <p role="alert" className="text-sm text-destructive">
            圖片不可超過 2 MiB。
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy || !file || tooLarge}
          onClick={async () => {
            if (file && (await onIconUpload(app, file))) setFile(null);
          }}
        >
          {app.iconId ? "上傳並取代" : "上傳圖示"}
        </Button>
        {app.iconId && (
          <Button variant="outline" disabled={busy} onClick={() => setConfirming(true)}>
            移除圖示
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="移除應用圖示？"
        description="此應用會改用名稱的第一個字；已儲存的圖示將清除。"
        confirmLabel="確認移除"
        destructive
        busy={busy}
        onConfirm={() => {
          void onIconRemove(app).then((done) => {
            if (done) setConfirming(false);
          });
        }}
      />
    </section>
  );
}
