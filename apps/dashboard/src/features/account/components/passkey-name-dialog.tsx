import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { Passkey } from "@/api/contract";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";

export const NICKNAME_MAX = 40;

/**
 * Names a Passkey so its owner can tell it apart ("工作用 Windows", "我的 iCloud"). Used
 * right after registration (skippable) and to rename an existing one. The name is only a
 * label; it never affects sign-in.
 */
export function PasskeyNameDialog({
  passkey,
  justCreated,
  onSave,
  onClose,
}: {
  passkey: Passkey | null;
  justCreated: boolean;
  onSave: (nickname: string | null) => Promise<void>;
  onClose: () => void;
}) {
  // The caller keys this component by Passkey, so the field starts from its current name.
  const [name, setName] = useState(passkey?.nickname ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const trimmed = name.trim();
  const tooLong = [...trimmed].length > NICKNAME_MAX;

  async function save(nickname: string | null) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(nickname);
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法儲存名稱。"));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmed || tooLong) return;
    void save(trimmed);
  }

  const suggestion = passkey?.provider?.name;
  return (
    <Dialog open={passkey !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader className="text-left">
            <DialogTitle>
              {justCreated ? "Passkey 已建立，幫它取個名字" : "重新命名 Passkey"}
            </DialogTitle>
            <DialogDescription>
              名稱只用來在這裡辨識，不會影響登入。
              {suggestion
                ? `系統辨識的來源是「${suggestion}」。`
                : "系統無法可靠辨識這把 Passkey 的來源。"}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="passkey-name">名稱</Label>
            <Input
              id="passkey-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={
                suggestion ? `例如：${suggestion}（工作用）` : "例如：工作用 Windows、我的 iCloud"
              }
              autoComplete="off"
              enterKeyHint="done"
              aria-invalid={tooLong || Boolean(error)}
              aria-describedby="passkey-name-hint"
              className="h-11 rounded-xl"
            />
            <p
              id="passkey-name-hint"
              className={
                tooLong ? "text-[13px] text-destructive" : "text-[13px] text-muted-foreground"
              }
            >
              {[...trimmed].length}/{NICKNAME_MAX} 字
            </p>
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2 sm:justify-between">
            {justCreated ? (
              <Button
                type="button"
                variant="ghost"
                className="rounded-full"
                disabled={busy}
                onClick={onClose}
              >
                略過
              </Button>
            ) : passkey?.nickname ? (
              <Button
                type="button"
                variant="ghost"
                className="rounded-full"
                disabled={busy}
                onClick={() => void save(null)}
              >
                清除名稱
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                className="rounded-full"
                disabled={busy}
                onClick={onClose}
              >
                取消
              </Button>
            )}
            <Button type="submit" className="rounded-full" disabled={busy || !trimmed || tooLong}>
              {busy && <Loader2 className="animate-spin" />}
              儲存名稱
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
