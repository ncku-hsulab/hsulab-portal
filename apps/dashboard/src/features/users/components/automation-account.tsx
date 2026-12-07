import { useContentSwap } from "@ncku-hsulab/ui/loading";
import { Bot, KeyRound, LogIn, RefreshCw, ShieldOff, UsersRound } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { getAutomationAccount, replaceAutomationKey, revokeAutomationAccount } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import {
  ActionRow,
  CopyRow,
  FieldRow,
  Section,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { formatDate } from "@ncku-hsulab/ui/lib/format";
import { errorMessage } from "@/lib/errors";
import { cn } from "@ncku-hsulab/ui/lib/utils";

const PUBLIC_KEY = /^[A-Za-z0-9_-]{43}$/;

/**
 * 自動化測試帳號 overview: its key and sign-ins, 更換金鑰 and a one-step 撤銷. It has no Email,
 * Passkey or NAS, so those rows are not shown.
 */
export function AutomationOverview({
  user,
  onChanged,
}: {
  user: AdminUser;
  onChanged: () => void;
}) {
  const load = useCallback(
    (signal: AbortSignal) => getAutomationAccount(user.id, signal),
    [user.id],
  );
  const [account, reload] = useResource(load, ["admin", "automation", user.id], true, true);
  const [replacing, setReplacing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const reauth = useReauth();
  const revoked = user.status === "DISABLED";

  const swap = useContentSwap(account.status === "loading");
  if (account.status !== "ready" || swap.hold)
    return (
      <PageState
        status={swap.hold ? "loading" : account.status}
        message={account.status === "error" ? account.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="value" groups={2} rows={3} />}
      />
    );
  const key = account.value.keys.find((row) => !row.revokedAt) ?? null;
  const sessions = account.value.activeSessions;

  async function revoke(): Promise<boolean> {
    try {
      await reauth(() => revokeAutomationAccount(user.id));
      toast.success("已撤銷");
      reload();
      onChanged();
      return true;
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法撤銷，請稍後再試。"));
      return false;
    }
  }

  return (
    <div className={swap.fade}>
      <Section caption="帳號" info="只能用金鑰登入 CLI；每次登入都會通知管理員。">
        <ValueRow icon={UsersRound} label="使用者名稱" value={`@${user.username}`} mono />
        <ValueRow icon={Bot} label="類型" value="自動化測試帳號" />
        <ValueRow
          icon={LogIn}
          label="登入中"
          value={revoked ? "—" : sessions === 0 ? "沒有" : `${sessions} 個`}
        />
      </Section>
      <Section caption="金鑰" footer={revoked ? "帳號已撤銷，金鑰不能再登入。" : undefined}>
        {key ? (
          <>
            <ValueRow icon={KeyRound} label="名稱" value={key.label} />
            <CopyRow label="金鑰 ID" value={key.keyId} mono />
            <ValueRow
              label="上次使用"
              value={key.lastUsedAt ? formatDate(key.lastUsedAt) : "尚未使用"}
            />
          </>
        ) : (
          <ValueRow icon={KeyRound} label="金鑰" value="沒有可用的金鑰" tone="muted" />
        )}
        {!revoked && (
          <ActionRow icon={RefreshCw} label="更換金鑰" onClick={() => setReplacing(true)} />
        )}
      </Section>
      {!revoked && (
        <Section footer="立即生效，無法復原。">
          <ActionRow
            icon={ShieldOff}
            label="撤銷帳號"
            destructive
            onClick={() => setRevoking(true)}
          />
        </Section>
      )}
      <ReplaceKeySheet
        open={replacing}
        onOpenChange={setReplacing}
        userId={user.id}
        onDone={() => {
          reload();
          onChanged();
        }}
      />
      <DeletionReview
        open={revoking}
        onOpenChange={setRevoking}
        title={`撤銷「${user.displayName}」？`}
        removed={[
          "金鑰立即失效",
          sessions ? `${sessions} 個登入立即結束` : "之後不能再登入",
          "HsuLab Connect 撤銷它的簽署金鑰",
        ]}
        kept={["稽核紀錄", "帳號（停用，不能再啟用）"]}
        hold
        summary="金鑰、登入與簽署會一起停止。"
        confirmLabel="撤銷帳號"
        verb="撤銷"
        onDelete={revoke}
      />
    </div>
  );
}

function ReplaceKeySheet({
  open,
  onOpenChange,
  userId,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string;
  onDone: () => void;
}) {
  const [publicKey, setPublicKey] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reauth = useReauth();
  const valid = PUBLIC_KEY.test(publicKey.trim()) && label.trim().length > 0;

  async function submit() {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      await reauth(() =>
        replaceAutomationKey(userId, { publicKey: publicKey.trim(), keyLabel: label.trim() }),
      );
      toast.success("已更換金鑰，舊的登入已結束");
      setPublicKey("");
      setLabel("");
      onOpenChange(false);
      onDone();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法更換金鑰。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title="更換金鑰"
      info="舊金鑰立即失效，現有的登入會結束。"
      submitLabel="更換"
      busy={busy}
      disabled={!valid}
      error={error}
      onSubmit={() => void submit()}
    >
      <Section label="新金鑰">
        <FieldRow id="replace-key" label="公鑰">
          <input
            id="replace-key"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            value={publicKey}
            onChange={(event) => setPublicKey(event.target.value)}
            placeholder="keygen 印出的公鑰"
            className={cn(insetControl, "font-mono text-[13px]")}
          />
        </FieldRow>
        <FieldRow id="replace-key-label" label="名稱">
          <input
            id="replace-key-label"
            maxLength={60}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="例如：實驗室 Mac"
            className={insetControl}
          />
        </FieldRow>
      </Section>
    </EditSheet>
  );
}
