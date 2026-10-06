import { CircleHelp, Fingerprint, KeyRound, Loader2, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getPasskeys, renamePasskey, revokePasskey } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CardItem } from "@/components/filter-tabs";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { PasskeyNameDialog } from "@/features/account/components/passkey-name-dialog";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format-date";

/** What to call a Passkey: the owner's name, else its known source, else a neutral label. */
export function passkeyTitle(passkey: Passkey): string {
  return passkey.nickname ?? passkey.provider?.name ?? "未命名的 Passkey";
}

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
          aria-label="查看這把 Passkey 的來源、同步與備份說明"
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
          {passkey.provider
            ? `來源依驗證器註冊時回報的型號辨識為「${passkey.provider.name}」，只供辨識，不影響登入權限。`
            : "註冊時沒有可辨識的來源資訊（較早註冊、瀏覽器未提供，或型號不在清單中）。可以自行命名來辨識。"}
        </p>
        <p>
          {passkey.deviceType === "multiDevice"
            ? "可同步：保存它的服務允許同步到你的其他裝置。"
            : "單一裝置：只保存在原本的裝置或安全金鑰中，登入時需要它。"}
          {passkey.backedUp
            ? "「已備份」表示保存它的服務在註冊時回報已完成備份，與網站或 NAS 的備份不同。"
            : "註冊時未回報已備份。"}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

/** Name, register and revoke the signed-in person's Passkeys. */
export function PasskeysPage() {
  const [passkeys, reload] = useResource(getPasskeys, ["account", "passkeys"], false, true);
  const reauth = useReauth();
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Passkey | null>(null);
  const [working, setWorking] = useState(false);
  const [naming, setNaming] = useState<{ passkey: Passkey; justCreated: boolean } | null>(null);

  async function add() {
    if (registering) return;
    setRegistering(true);
    setError("");
    try {
      const created = await reauth(registerPasskey);
      reload();
      // Offer a name straight away, so the new Passkey is recognisable later.
      setNaming({ passkey: created, justCreated: true });
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) setError(passkeyError(failure));
    } finally {
      setRegistering(false);
    }
  }

  async function revoke() {
    if (!pending || working) return;
    setWorking(true);
    setError("");
    try {
      await reauth(() => revokePasskey(pending.id));
      reload();
      toast.success("Passkey 已撤銷。裝置上可能仍會顯示它，但已不能登入。");
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法撤銷 Passkey。"));
    } finally {
      setPending(null);
      setWorking(false);
    }
  }

  async function saveName(nickname: string | null) {
    if (!naming) return;
    await renamePasskey(naming.passkey.id, nickname);
    reload();
    toast.success(nickname ? `已命名為「${nickname}」。` : "已清除名稱。");
    setNaming(null);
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
        description="以裝置解鎖或安全金鑰登入，不必輸入驗證碼。新增或撤銷前會請你重新驗證。"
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
              <div className="flex items-start gap-3.5 px-4 py-3.5">
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                  <KeyRound className="size-[18px]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium break-words">{passkeyTitle(passkey)}</p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {passkey.provider
                      ? passkey.nickname
                        ? `來源：${passkey.provider.name}`
                        : "尚未命名"
                      : passkey.nickname
                        ? "來源未知"
                        : "來源未知，可以命名來辨識"}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <StatusBadge
                      label={passkey.deviceType === "multiDevice" ? "可同步" : "單一裝置"}
                    />
                    <StatusBadge
                      label={passkey.backedUp ? "已備份" : "未回報備份"}
                      tone={passkey.backedUp ? "good" : "neutral"}
                    />
                  </div>
                  <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[13px] text-muted-foreground">
                    <div className="contents">
                      <dt className="whitespace-nowrap">建立</dt>
                      <dd>{formatDate(passkey.createdAt)}</dd>
                    </div>
                    <div className="contents">
                      <dt className="whitespace-nowrap">上次使用</dt>
                      <dd>
                        {passkey.lastUsedAt ? formatDate(passkey.lastUsedAt) : "尚未用來登入"}
                      </dd>
                    </div>
                  </dl>
                </div>
                <div className="flex shrink-0 items-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 rounded-full text-muted-foreground"
                    aria-label={`重新命名「${passkeyTitle(passkey)}」`}
                    onClick={() => setNaming({ passkey, justCreated: false })}
                  >
                    <Pencil className="size-4" aria-hidden />
                  </Button>
                  <PasskeyHelp passkey={passkey} />
                </div>
              </div>
              <div className="flex justify-end px-4 pb-3">
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                  aria-label={`撤銷「${passkeyTitle(passkey)}」`}
                  onClick={() => setPending(passkey)}
                >
                  撤銷
                </Button>
              </div>
            </CardItem>
          ))}
        </ul>
      )}
      <p className="mt-3 px-1 text-[13px] text-muted-foreground">
        Passkey 是登入方式；「登入裝置」列出目前仍有效的登入。撤銷 Passkey
        不會結束已建立的登入，需要時到「登入裝置」登出。
      </p>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void revoke()}
        title={pending ? `撤銷「${passkeyTitle(pending)}」？` : "撤銷這把 Passkey？"}
        description="撤銷後不能再用它登入；已建立的登入不受影響。"
        confirmLabel="確認撤銷"
      />
      <PasskeyNameDialog
        key={naming?.passkey.id ?? "closed"}
        passkey={naming?.passkey ?? null}
        justCreated={naming?.justCreated ?? false}
        onSave={saveName}
        onClose={() => setNaming(null)}
      />
    </>
  );
}
