import { useState } from "react";
import { toast } from "sonner";
import { getIdentities, getOAuthProviders, startOAuth, unlinkIdentity } from "@/api/client";
import type { ProviderKey } from "@/api/contract";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { ProfileRow, RowButton, Section } from "@ncku-hsulab/ui/list";
import { Notice, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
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

  const rows = useRememberedCount(
    "linked-accounts",
    providers.status === "ready" ? providers.value.length : undefined,
    2,
  );
  return (
    <>
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      {waiting && (
        <output className="mb-4 block text-sm text-muted-foreground">在新視窗完成連結…</output>
      )}
      <PageState
        status={
          identities.status === "error" || providers.status === "error"
            ? "error"
            : identities.status === "ready" && providers.status === "ready"
              ? "ready"
              : "loading"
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
        skeleton={<ListSkeleton variant="profile" rows={rows} />}
      >
        {identities.status === "ready" && providers.status === "ready" && (
          <Section label="連結帳號" footer="連結後可以用它登入。">
            {providers.value.map(({ provider, configured }) => {
              const identity = identities.value.find((item) => item.provider === provider);
              return (
                <ProfileRow
                  key={provider}
                  avatar={
                    <span className="grid size-8 place-items-center rounded-[9px] bg-muted">
                      <ProviderIcon provider={provider} className="size-[18px]" />
                    </span>
                  }
                  name={providerLabel[provider]}
                  subtitle={identity ? `@${identity.username}` : undefined}
                  value={identity ? undefined : configured ? undefined : "未開放"}
                  tone="muted"
                  trailing={
                    identity ? (
                      <RowButton destructive onClick={() => setPending(provider)}>
                        解除
                      </RowButton>
                    ) : (
                      configured && (
                        <RowButton
                          busy={linking === provider}
                          disabled={linking !== null}
                          onClick={() => void link(provider)}
                        >
                          連結
                        </RowButton>
                      )
                    )
                  }
                />
              );
            })}
          </Section>
        )}
      </PageState>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void unlink()}
        title={pending ? `解除 ${providerLabel[pending]} 連結？` : ""}
        description="之後不能再用它登入，可以再連結。"
        confirmLabel="解除連結"
      />
    </>
  );
}
