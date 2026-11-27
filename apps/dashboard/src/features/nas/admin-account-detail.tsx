import { ArrowUpRight, ChevronLeft } from "lucide-react";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { getUser, updateUser, type UpdateUserInput } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InitialAvatar } from "@/components/initial-avatar";
import { Segmented } from "@/components/segmented";
import { StatusText } from "@/components/status-text";
import { Switch } from "@/components/ui/switch";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format-date";
import { FieldList, FieldRow } from "./admin-rows";
import { describeNasError, nasTone, type NasItem } from "./admin-model";
import { CopyButton } from "./copy-button";
import { nasStatus, type NasOverview } from "./client";

type Tier = NasItem["tier"];
const tierLabel = { MEMBER: "NAS 一般成員", ADMIN: "NAS 管理員" } as const;
const accessLabel = (tier: Tier | null) => (tier ? tierLabel[tier] : "不開通");

/**
 * One NAS account: who it is, what it may do, and whether NAS has caught up. Tier and access
 * change the person's Portal NAS permission (PATCH /admin/users/{id}) behind re-verification;
 * the sync applies it to DSM.
 */
export function NasAccountDetail({
  item,
  data,
  currentUserId,
  onBack,
}: {
  item: NasItem;
  data: NasOverview;
  currentUserId: string;
  /** Phones: the way back to the list. */
  onBack?: () => void;
}) {
  const load = useCallback((signal: AbortSignal) => getUser(item.userId, signal), [item.userId]);
  const [userResource] = useResource(load, ["admin", "user", item.userId], true, true);
  const user = userResource.status === "ready" ? userResource.value : null;
  // The saved permission; the NAS account shows what was last applied.
  const desired: Tier | null = user ? (user.nasTier ?? null) : item.tier;
  const shownTier = desired ?? item.tier;
  const groups = data.groups.find((row) => row.tier === shownTier)?.groups ?? [];
  const self = item.userId === currentUserId;

  return (
    <article aria-labelledby="nas-account-title" className="min-w-0">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          className="group -ml-1 mb-3 inline-flex min-h-9 items-center gap-1 rounded-full pr-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft
            className="size-4 transition-transform group-hover:-translate-x-0.5"
            aria-hidden
          />
          NAS
        </button>
      )}
      <header className="mb-4 flex items-center gap-3.5">
        <InitialAvatar name={item.displayName} className="size-12 text-base" />
        <div className="min-w-0">
          <h2
            id="nas-account-title"
            className="truncate text-xl leading-tight font-semibold tracking-tight"
          >
            {item.displayName}
          </h2>
          <a
            href={`/admin/users/u/${encodeURIComponent(item.userId)}`}
            className="mt-0.5 inline-flex items-center gap-0.5 text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Portal @{item.portalUsername}
            <ArrowUpRight className="size-3.5" aria-hidden />
          </a>
        </div>
      </header>

      <SyncState item={item} desired={desired} user={user} />

      <FieldList label="NAS 帳號" className="mt-4">
        <FieldRow label="NAS 帳號">
          <code className="min-w-0 font-mono text-[14px] break-all">{item.username}</code>
          <CopyButton value={item.username} label="NAS 帳號" />
        </FieldRow>
        <AccessRows
          key={`${item.userId}:${desired ?? "none"}`}
          item={item}
          user={user}
          desired={desired}
          shownTier={shownTier}
          self={self}
        />
        <FieldRow label="群組">
          <code className="min-w-0 font-mono text-[14px] [overflow-wrap:anywhere]">
            {groups.join(" + ") || "—"}
          </code>
        </FieldRow>
        <FieldRow label="密碼">
          <span className={item.passwordSetAt ? undefined : "text-muted-foreground"}>
            {item.passwordSetAt ? `已設定 · ${formatDate(item.passwordSetAt)}` : "尚未設定"}
          </span>
        </FieldRow>
      </FieldList>
      {!item.passwordSetAt && item.status === "ACTIVE" && (
        <p className="mt-2 text-[13px] text-pretty text-muted-foreground">
          由本人在「NAS 帳號」頁設定密碼後，才能用 SMB 或 DSM 帳密登入。
        </p>
      )}
    </article>
  );
}

/** Where the account stands, in one line; a failure says what went wrong and what happens next. */
function SyncState({
  item,
  desired,
  user,
}: {
  item: NasItem;
  desired: Tier | null;
  user: AdminUser | null;
}) {
  const pendingUser = (user?.status ?? item.userStatus) === "PENDING";
  const waiting =
    item.status !== "ERROR" &&
    item.status !== "APPLYING" &&
    ((desired === null && item.status !== "DISABLED") ||
      (desired !== null && (item.status === "DISABLED" || desired !== item.tier)));
  let note: string | null = null;
  if (item.status === "ERROR") note = `${describeNasError(item.errorCode)}系統會自動重試。`;
  else if (pendingUser) note = "Portal 帳號待啟用；完成 email 驗證後自動開通。";
  else if (item.status === "APPLYING" || waiting) note = "已儲存，等待下次同步套用到 NAS。";
  return (
    <div>
      <StatusText label={nasStatus[item.status]} tone={nasTone[item.status]} />
      {note && (
        <p
          className={
            item.status === "ERROR"
              ? "mt-1 text-[13px] text-pretty text-destructive"
              : "mt-1 text-[13px] text-pretty text-muted-foreground"
          }
        >
          {note}
        </p>
      )}
    </div>
  );
}

/** 身分 and NAS 存取: each change is confirmed, then re-verified and saved. */
function AccessRows({
  item,
  user,
  desired,
  shownTier,
  self,
}: {
  item: NasItem;
  user: AdminUser | null;
  desired: Tier | null;
  shownTier: Tier;
  self: boolean;
}) {
  const reauth = useReauth();
  const [pending, setPending] = useState<{ tier: Tier | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = user !== null && !busy;

  async function apply() {
    if (!pending || !user) return;
    setBusy(true);
    try {
      const input: UpdateUserInput = { nasTier: pending.tier, expectedNasTier: desired };
      await reauth(() => updateUser(item.userId, input));
      toast.success("已儲存 NAS 權限，等待系統同步");
      setPending(null);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法完成變更。"));
      setPending(null);
    } finally {
      setBusy(false);
    }
  }

  const next = pending?.tier ?? null;
  const consequence =
    next === "ADMIN"
      ? "此人將能管理 DSM 與所有共享資料夾。"
      : next === null
        ? "既有 NAS 帳號與檔案保留，系統將停用存取。"
        : "依 NAS 成員群組權限存取。";
  return (
    <>
      <FieldRow label="身分">
        <Segmented
          label="NAS 身分"
          value={shownTier}
          disabled={!ready || desired === null}
          options={[
            { value: "MEMBER", label: "成員" },
            { value: "ADMIN", label: "管理員" },
          ]}
          onChange={(tier) => tier !== desired && setPending({ tier })}
        />
      </FieldRow>
      <FieldRow label="NAS 存取">
        <span className="text-muted-foreground">{desired === null ? "已停用" : "允許"}</span>
        <Switch
          aria-label="允許 NAS 存取"
          checked={desired !== null}
          disabled={!ready}
          onCheckedChange={(on) => setPending({ tier: on ? shownTier : null })}
        />
      </FieldRow>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        busy={busy}
        destructive={next !== "MEMBER"}
        title={`變更「${item.displayName}」的 NAS 權限？`}
        description={`NAS 權限：${accessLabel(desired)} → ${accessLabel(next)}。${consequence}系統會自動同步。${self ? "你也需要重新登入。" : "此人的所有裝置會登出。"}`}
        confirmLabel="套用變更"
        onConfirm={() => void apply()}
      />
    </>
  );
}
