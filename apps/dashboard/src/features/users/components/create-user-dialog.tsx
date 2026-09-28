import { Loader2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import type { createUser } from "@/api/client";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type CreateUserInput = Parameters<typeof createUser>[0];

/** New central account; it starts pending and no invitation is sent from here. */
export function CreateUserDialog({
  open,
  onOpenChange,
  busy,
  onSubmit,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  onSubmit: (input: CreateUserInput) => Promise<boolean>;
  /** The last attempt's error, shown above the actions. */
  error?: ReactNode;
}) {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const created = await onSubmit({
      username: username.trim(),
      email: email.trim(),
      displayName: displayName.trim(),
      roles: [role],
    });
    if (created) {
      setUsername("");
      setEmail("");
      setDisplayName("");
      setRole("member");
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="rounded-2xl sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>新增中央帳號</DialogTitle>
          <DialogDescription>新帳號預設待啟用；這裡不會發送邀請信。</DialogDescription>
        </DialogHeader>
        <form id="create-user-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="new-user-username">使用者名稱</Label>
            <Input
              id="new-user-username"
              required
              minLength={3}
              maxLength={32}
              pattern="[a-zA-Z][a-zA-Z0-9._-]{2,31}"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="new-user-name">顯示名稱</Label>
            <Input
              id="new-user-name"
              required
              maxLength={120}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="new-user-email">電子郵件</Label>
            <Input
              id="new-user-email"
              required
              type="email"
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label htmlFor="new-user-role">平台角色</Label>
            <Select value={role} onValueChange={(value) => setRole(value as "member" | "admin")}>
              <SelectTrigger id="new-user-role" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">member</SelectItem>
                <SelectItem value="admin">admin</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </form>
        {error}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            className="rounded-full"
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button type="submit" form="create-user-form" className="rounded-full" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {busy ? "建立中…" : "建立帳號"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
