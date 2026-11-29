import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { getIdentities, getOAuthProviders, startOAuth, unlinkIdentity } from "@/api/client";
import type { ProviderKey } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CardItem } from "@/components/filter-tabs";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { formatShortDate } from "@/lib/format-date";
import { BLOCKED_TEXT, useProviderHop } from "@/features/auth/lib/use-provider-hop";

/** GitHub / Discord accounts that can be used to sign in. */
export function LinkedAccountsPage() {
  const [identities, reload] = useResource(getIdentities, ["account", "identities"]);
  const [providers, reloadProviders] = useResource(getOAuthProviders, ["oauth-providers"]);
  const [linking, setLinking] = useState<ProviderKey | null>(null);
  const [pending, setPending] = useState<ProviderKey | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const reauth = useReauth();
  const hop = useProviderHop();
  const [waiting, setWaiting] = useState(false);

  async function link(provider: ProviderKey) {
    if (linking) return;
    setLinking(provider);
    setError("");
    try {
      const outcome = await hop(
        (popup) => reauth(() => startOAuth(provider, "link", undefined, popup)),
        {
          onIdle: () => {
            setLinking(null);
            setWaiting(false);
          },
          onResult: (result) => {
            setLinking(null);
            setWaiting(false);
            if (result?.kind === "linked") {
              reload();
              toast.success("已連結帳號，之後可以用它登入。");
            } else if (result?.kind === "error") setError(result.message);
          },
        },
      );
      if (outcome === "waiting") setWaiting(true);
      else if (outcome === "blocked") {
        setLinking(null);
        setError(BLOCKED_TEXT);
      }
    } catch (failure) {
      setLinking(null);
      if (failure instanceof ReauthCancelled) return;
      setError(errorMessage(failure, `暫時無法前往 ${providerLabel[provider]}，請稍後再試。`));
    }
  }

  async function unlink() {
    if (!pending || working) return;
    setWorking(true);
    setError("");
    try {
      await reauth(() => unlinkIdentity(pending));
      reload();
      toast.success(`已解除 ${providerLabel[pending]} 連結。`);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法解除連結。"));
    } finally {
      setPending(null);
      setWorking(false);
    }
  }

  const loading = identities.status !== "ready" || providers.status !== "ready";
  return (
    <>
      <PageHeader
        title="連結的帳號"
        description="連結後可以用 GitHub 或 Discord 登入。連結需要近期登入。"
      />
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      {waiting && (
        <p role="status" className="mb-4 text-sm text-muted-foreground">
          在新視窗完成連結…
        </p>
      )}
      {loading ? (
        <DataState
          status={
            identities.status === "error" || providers.status === "error" ? "error" : "loading"
          }
          message={
            identities.status === "error"
              ? identities.message
              : providers.status === "error"
                ? providers.message
                : undefined
          }
          onRetry={() => {
            reload();
            reloadProviders();
          }}
          rows={2}
        />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {providers.value.map(({ provider, configured }, index) => {
            const identity = identities.value.find((item) => item.provider === provider);
            return (
              <CardItem key={provider} index={index}>
                <div className="flex items-center gap-3.5 px-4 py-3.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                    <ProviderIcon provider={provider} className="size-[18px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{providerLabel[provider]}</p>
                    <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                      {identity
                        ? `@${identity.username} · 連結於 ${formatShortDate(identity.createdAt)}`
                        : configured
                          ? "尚未連結"
                          : "伺服器尚未開放"}
                    </p>
                  </div>
                  {identity ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setPending(provider)}
                    >
                      解除
                    </Button>
                  ) : (
                    configured && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="rounded-full"
                        disabled={linking !== null}
                        onClick={() => void link(provider)}
                      >
                        {linking === provider && <Loader2 className="animate-spin" />}
                        連結
                      </Button>
                    )
                  )}
                </div>
              </CardItem>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void unlink()}
        title={pending ? `解除 ${providerLabel[pending]} 連結？` : ""}
        description="解除後不能再用這個帳號登入；已建立的登入不受影響，之後可以重新連結。"
        confirmLabel="解除連結"
      />
    </>
  );
}
