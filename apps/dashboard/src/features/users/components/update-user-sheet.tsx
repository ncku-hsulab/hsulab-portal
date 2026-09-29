import { ArrowLeft, Loader2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { toast } from "sonner";
import { resetUserMfa } from "@/api/client";
import type { UpdateUserInput } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { InitialAvatar } from "@/components/initial-avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks/use-media-query";
import { errorMessage } from "@/lib/errors";
import { UserSecurityPanel } from "./user-security-panel";

type Role = NonNullable<UpdateUserInput["roles"]>[number];
type StatusChoice = "unchanged" | NonNullable<UpdateUserInput["status"]>;
const roles = ["member", "admin"] as const satisfies readonly Role[];

function isEditableRole(role: string): role is Role {
  return roles.some((candidate) => candidate === role);
}

/**
 * Change an account's status or roles. Two steps: choose, then review the effect; the server
 * re-checks everything and revokes the person's sessions on success.
 */
export function UpdateUserSheet({
  user,
  busy,
  onSubmit,
  onClose,
}: {
  user: AdminUser | null;
  busy: boolean;
  onSubmit: (input: UpdateUserInput) => Promise<void>;
  onClose: () => void;
}) {
  const desktop = useMediaQuery("(min-width: 640px)");
  return (
    <Sheet open={user !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <SheetContent
        side={desktop ? "right" : "bottom"}
        className={
          desktop
            ? "w-full gap-0 overflow-y-auto sm:max-w-md"
            : "max-h-[90dvh] gap-0 overflow-y-auto rounded-t-[28px] border-0"
        }
      >
        {user && <UpdateUserForm key={user.id} user={user} busy={busy} onSubmit={onSubmit} />}
      </SheetContent>
    </Sheet>
  );
}

function UpdateUserForm({
  user,
  busy,
  onSubmit,
}: {
  user: AdminUser;
  busy: boolean;
  onSubmit: (input: UpdateUserInput) => Promise<void>;
}) {
  const reduced = useReducedMotion();
  const [statusChoice, setStatusChoice] = useState<StatusChoice>("unchanged");
  const [selectedRoles, setSelectedRoles] = useState<Role[]>(user.roles.filter(isEditableRole));
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [reason, setReason] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [securityRevision, setSecurityRevision] = useState(0);

  async function resetMfa() {
    setResetBusy(true);
    try {
      await resetUserMfa(user.id, reason.trim());
      toast.success("已重設驗證器並登出此人的所有裝置，通知信已寄出。");
      setResetting(false);
      setReason("");
      setSecurityRevision((value) => value + 1);
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法重設驗證器。"));
    } finally {
      setResetBusy(false);
    }
  }
  const hasOtherRoles = user.roles.some((role) => !isEditableRole(role));
  const statusChanged = statusChoice !== "unchanged" && statusChoice !== user.status;
  const rolesChanged =
    !hasOtherRoles &&
    (selectedRoles.length !== user.roles.length ||
      selectedRoles.some((role) => !user.roles.includes(role)));
  const invalidRoles = rolesChanged && selectedRoles.length === 0;
  const hasChanges = (statusChanged || rolesChanged) && !invalidRoles;
  const input: UpdateUserInput = {
    ...(statusChanged ? { status: statusChoice } : {}),
    ...(rolesChanged ? { roles: selectedRoles } : {}),
  };

  function toggleRole(role: Role) {
    setSelectedRoles((current) =>
      current.includes(role) ? current.filter((value) => value !== role) : [...current, role],
    );
    setConfirming(false);
  }

  const offset = reduced ? 0 : 28;
  return (
    <>
      <SheetHeader className="border-b border-border pb-4">
        <div className="flex items-center gap-3">
          <InitialAvatar name={user.displayName} className="size-11" />
          <div className="min-w-0">
            <SheetTitle id="user-update-title" className="truncate">
              管理「{user.displayName}」
            </SheetTitle>
            <SheetDescription className="truncate">
              @{user.username} · {user.email}
            </SheetDescription>
          </div>
        </div>
      </SheetHeader>
      <div className="relative overflow-hidden p-4">
        <AnimatePresence mode="popLayout" initial={false}>
          {resetting ? (
            <motion.div
              key="reset"
              initial={{ opacity: 0, x: offset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: offset }}
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
              className="grid gap-5"
            >
              <button
                type="button"
                disabled={resetBusy}
                onClick={() => setResetting(false)}
                className="-ml-2 inline-flex h-9 w-fit items-center gap-1.5 rounded-full px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ArrowLeft className="size-4" aria-hidden />
                返回
              </button>
              <div className="rounded-2xl border border-destructive/25 bg-destructive/5 p-4 text-sm leading-6">
                <h3 className="font-semibold">重設「{user.displayName}」的驗證器</h3>
                <p className="mt-1.5">
                  會移除驗證器與所有復原碼，並登出此人的所有裝置；此人重新登入後需要自行重新設定。系統會寄通知信並記錄原因。
                </p>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mfa-reset-reason">原因</Label>
                <Textarea
                  id="mfa-reset-reason"
                  value={reason}
                  maxLength={200}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="例如：成員遺失手機，已當面確認身分"
                  className="min-h-24 rounded-xl"
                />
              </div>
              <Button
                variant="destructive"
                className="rounded-full"
                disabled={resetBusy || reason.trim().length < 2}
                onClick={() => void resetMfa()}
              >
                {resetBusy && <Loader2 className="animate-spin" />}
                重設驗證器
              </Button>
            </motion.div>
          ) : !confirming ? (
            <motion.div
              key="edit"
              initial={{ opacity: 0, x: -offset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -offset }}
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
              className="grid gap-5"
            >
              <p className="text-xs leading-5 text-muted-foreground">
                選項根據目前載入的列表呈現；提交時伺服器會重新檢查實際角色、狀態與 email 驗證。
              </p>
              <div className="grid gap-1.5">
                <Label htmlFor="user-status">帳號狀態</Label>
                <Select
                  value={statusChoice}
                  disabled={busy}
                  onValueChange={(next) => {
                    if (next === "unchanged" || next === "ACTIVE" || next === "DISABLED") {
                      setStatusChoice(next);
                      setConfirming(false);
                    }
                  }}
                >
                  <SelectTrigger id="user-status" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unchanged">維持現狀（{user.status}）</SelectItem>
                    <SelectItem value="ACTIVE">啟用</SelectItem>
                    <SelectItem value="DISABLED">停用</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">平台角色</legend>
                {roles.map((role) => (
                  <label
                    key={role}
                    htmlFor={`user-role-${role}`}
                    className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border bg-card px-3.5 has-data-[state=checked]:border-primary/30 has-data-[state=checked]:bg-accent/60"
                  >
                    <Checkbox
                      id={`user-role-${role}`}
                      checked={selectedRoles.includes(role)}
                      disabled={busy || hasOtherRoles}
                      onCheckedChange={() => toggleRole(role)}
                    />
                    <span className="font-mono text-sm">{role}</span>
                  </label>
                ))}
                {hasOtherRoles && (
                  <p className="text-xs leading-5 text-muted-foreground">
                    此帳號另有目前契約不支援編輯的角色；為避免覆蓋，這裡只可變更狀態。
                  </p>
                )}
                {invalidRoles && (
                  <p role="alert" className="text-xs text-destructive">
                    至少須保留一個角色。
                  </p>
                )}
              </fieldset>
              <UserSecurityPanel
                user={user}
                revision={securityRevision}
                onReset={() => setResetting(true)}
              />
              <ul className="grid gap-1.5 rounded-xl bg-muted px-4 py-3 text-[13px] leading-6 text-muted-foreground">
                <li>最後一位啟用中的 admin 不可停用，也不可移除 admin 角色。</li>
                <li>未驗證 email 的帳號不可啟用；列表不提供驗證資訊，由伺服器判定。</li>
                <li>變更成功會撤銷該成員目前所有 sessions；若變更自己，也需要重新登入。</li>
              </ul>
              <Button
                className="rounded-full"
                disabled={busy || !hasChanges}
                onClick={() => setConfirming(true)}
              >
                檢視變更與影響
              </Button>
            </motion.div>
          ) : (
            <motion.div
              key="confirm"
              initial={{ opacity: 0, x: offset }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: offset }}
              transition={{ type: "spring", stiffness: 420, damping: 40 }}
              className="grid gap-5"
            >
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirming(false)}
                className="-ml-2 inline-flex h-9 w-fit items-center gap-1.5 rounded-full px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ArrowLeft className="size-4" aria-hidden />
                返回修改
              </button>
              <div className="rounded-2xl border border-warning/30 bg-warning-soft/60 p-4">
                <h3 className="font-semibold">請確認後再提交</h3>
                <dl className="mt-3 grid grid-cols-[4.5rem_minmax(0,1fr)] gap-y-2 text-sm">
                  <dt className="text-muted-foreground">成員</dt>
                  <dd>
                    {user.displayName}（@{user.username}）
                  </dd>
                  <dt className="text-muted-foreground">狀態</dt>
                  <dd>{input.status ? `${user.status} → ${input.status}` : "不變"}</dd>
                  <dt className="text-muted-foreground">角色</dt>
                  <dd>
                    {input.roles ? `${user.roles.join(", ")} → ${input.roles.join(", ")}` : "不變"}
                  </dd>
                </dl>
                <p className="mt-3 text-sm leading-6">
                  伺服器成功更新後會撤銷此人的 sessions；失敗不會自動重送。
                </p>
              </div>
              <Button className="rounded-full" disabled={busy} onClick={() => void onSubmit(input)}>
                {busy && <Loader2 className="animate-spin" />}
                {busy ? "送出中…" : "確認更新並撤銷 sessions"}
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}
