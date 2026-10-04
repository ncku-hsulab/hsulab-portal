import { CircleHelp, Fingerprint, KeyRound, Loader2, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getPasskeys, revokePasskey } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CardItem } from "@/components/filter-tabs";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";

function PasskeyHelp({ passkey }: { passkey: Passkey }) {
  const [open, setOpen] = useState(false);

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 rounded-full text-muted-foreground"
          aria-label="查看這把 Passkey 的同步與備份說明"
          aria-expanded={open}
          onClick={(event) => {
            event.preventDefault();
            setOpen((current) => !current);
          }}
        >
          <CircleHelp className="size-4" aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        sideOffset={6}
        collisionPadding={12}
        className="max-w-[min(20rem,calc(100vw-2rem))] space-y-2 text-left leading-relaxed"
      >
        <p>
          {passkey.deviceType === "multiDevice"
            ? "這把 Passkey 支援透過密碼管理工具同步到其他裝置，例如 iCloud 鑰匙圈。這個分類不代表特定品牌。"
            : "這把 Passkey 保存在原本的裝置或安全金鑰中，例如 Windows Hello。登入時需要使用原本保存它的裝置或金鑰。"}
        </p>
        <p>
          {passkey.backedUp
            ? "「已備份」表示保存 Passkey 的服務在註冊時回報已完成備份，與網站或 NAS 的備份不同。"
            : "這把 Passkey 在註冊時未回報已完成備份。"}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

/** Register and revoke Passkeys. */
export function PasskeysPage() {
  const [passkeys, reload] = useResource(getPasskeys, ["account", "passkeys"]);
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  async function add() {
    setRegistering(true);
    setError("");
    try {
      await registerPasskey();
      reload();
      toast.success("Passkey 已註冊，下次可以直接用它登入。");
    } catch (failure) {
      setError(passkeyError(failure));
    } finally {
      setRegistering(false);
    }
  }

  async function revoke() {
    if (!pending) return;
    setWorking(true);
    try {
      await revokePasskey(pending);
      reload();
      toast.success("Passkey 已撤銷。裝置上可能仍會顯示它，但已不能登入。");
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法撤銷 Passkey。"));
    } finally {
      setPending(null);
      setWorking(false);
    }
  }

  const addButton = (
    <Button onClick={() => void add()} disabled={registering} className="rounded-full">
      {registering ? <Loader2 className="animate-spin" /> : <Plus />}
      {registering ? "註冊中…" : "註冊 Passkey"}
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Passkey"
        description="以裝置解鎖或安全金鑰登入，不必輸入驗證碼。註冊需要近期登入。"
        actions={passkeys.status === "ready" && passkeys.value.length > 0 ? addButton : undefined}
      />
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      {passkeys.status !== "ready" ? (
        <DataState
          status={passkeys.status}
          message={passkeys.status === "error" ? passkeys.message : undefined}
          onRetry={reload}
          rows={2}
        />
      ) : passkeys.value.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <span className="mb-3 grid size-12 place-items-center rounded-full bg-muted">
            <Fingerprint className="size-6" aria-hidden />
          </span>
          <p className="font-medium">尚未註冊 Passkey</p>
          <p className="mt-1 mb-5 max-w-xs text-sm text-muted-foreground">
            註冊後可以用指紋、臉部或裝置密碼登入。
          </p>
          {addButton}
        </div>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {passkeys.value.map((passkey, index) => (
            <CardItem key={passkey.id} index={index}>
              <div className="flex items-center gap-3.5 px-4 py-3.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                  <KeyRound className="size-[18px]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {passkey.deviceType === "multiDevice" ? "可跨裝置同步" : "裝置專用"}
                    {passkey.backedUp && <StatusBadge label="已備份" tone="good" />}
                  </p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
                    {passkey.deviceType === "multiDevice"
                      ? "支援透過密碼管理工具同步到其他裝置。"
                      : "需使用原本保存它的裝置或安全金鑰。"}
                  </p>
                  <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                    建立 {formatShortDate(passkey.createdAt)}
                    {passkey.lastUsedAt && ` · 上次使用 ${formatShortDate(passkey.lastUsedAt)}`}
                  </p>
                </div>
                <PasskeyHelp passkey={passkey} />
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setPending(passkey.id)}
                >
                  撤銷
                </Button>
              </div>
            </CardItem>
          ))}
        </ul>
      )}
      <p className="mt-3 px-1 text-[13px] text-muted-foreground">
        撤銷 Passkey 不會結束已建立的登入；需要時到「登入裝置」登出。
      </p>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void revoke()}
        title="撤銷這把 Passkey？"
        description="撤銷後不能再用它登入；已建立的登入不受影響。"
        confirmLabel="確認撤銷"
      />
    </>
  );
}
