import { Loader2, LogOut, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  getIdentities,
  getOAuthProviders,
  getPasskeys,
  getSessions,
  revokeAllSessions,
  revokePasskey,
  revokeSession,
  startOAuth,
  unlinkIdentity,
} from "@/api/client";
import type { AccountSession, ProviderKey } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { CardItem } from "@/components/filter-tabs";
import { DataState, NotConnected, Notice, PageHeader } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatShortDate } from "@/lib/format-date";

const authMethodLabels: Record<AccountSession["authMethod"], string> = {
  EMAIL: "電子郵件驗證",
  PASSKEY: "Passkey",
  GITHUB: "GitHub",
  DISCORD: "Discord",
};

type Pending =
  | { kind: "passkey"; id: string }
  | { kind: "session"; session: AccountSession }
  | { kind: "all-sessions" }
  | { kind: "identity"; provider: ProviderKey }
  | null;

/** Passkeys and active sign-ins for the signed-in person. */
export function SecurityPage({ onLogout }: { onLogout: () => void }) {
  const [passkeys, reloadPasskeys] = useResource(getPasskeys);
  const [sessions, reloadSessions] = useResource(getSessions);
  const [identities, reloadIdentities] = useResource(getIdentities);
  const [providers] = useResource(getOAuthProviders);
  const [linking, setLinking] = useState<ProviderKey | null>(null);
  const [allSessions, setAllSessions] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Pending>(null);
  const [working, setWorking] = useState(false);

  async function addPasskey() {
    setRegistering(true);
    setError("");
    try {
      await registerPasskey();
      reloadPasskeys();
      toast.success("Passkey 已註冊。下次可以使用 Passkey 登入。");
    } catch (failure) {
      setError(passkeyError(failure));
    } finally {
      setRegistering(false);
    }
  }

  async function link(provider: ProviderKey) {
    setLinking(provider);
    setError("");
    try {
      window.location.assign(await startOAuth(provider, "link"));
    } catch (failure) {
      setLinking(null);
      setError(errorMessage(failure, `暫時無法前往 ${providerLabel[provider]}，請稍後再試。`));
    }
  }

  async function confirmPending() {
    if (!pending) return;
    setWorking(true);
    setError("");
    try {
      if (pending.kind === "passkey") {
        await revokePasskey(pending.id);
        reloadPasskeys();
        toast.success("Passkey 已撤銷，不能再用它登入。裝置上可能仍會顯示這把 Passkey。");
      } else if (pending.kind === "identity") {
        await unlinkIdentity(pending.provider);
        reloadIdentities();
        toast.success(`已解除 ${providerLabel[pending.provider]} 連結。`);
      } else if (pending.kind === "session") {
        await revokeSession(pending.session.id);
        if (pending.session.current) onLogout();
        else reloadSessions();
      } else {
        await revokeAllSessions();
        onLogout();
      }
      setPending(null);
    } catch (failure) {
      setError(
        errorMessage(
          failure,
          pending.kind === "passkey"
            ? "暫時無法撤銷 Passkey。"
            : pending.kind === "identity"
              ? "暫時無法解除連結。"
              : "暫時無法撤銷登入紀錄。",
        ),
      );
      setPending(null);
    } finally {
      setWorking(false);
    }
  }

  return (
    <>
      <PageHeader title="帳號安全" />

      <section
        aria-labelledby="passkey-heading"
        className="flex flex-wrap items-center justify-between gap-3"
      >
        <div>
          <h2 id="passkey-heading" className="text-sm font-semibold">
            Passkey
          </h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            以裝置解鎖或安全金鑰登入。註冊需要近期登入。
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => void addPasskey()}
          disabled={registering}
          className="rounded-full"
        >
          {registering ? <Loader2 className="animate-spin" /> : <Plus />}
          {registering ? "註冊中…" : "註冊 Passkey"}
        </Button>
      </section>

      {error && (
        <Notice tone="error" className="mt-4">
          {error}
        </Notice>
      )}

      <section className="mt-4" aria-label="已註冊的 Passkey">
        {passkeys.status !== "ready" ? (
          <DataState
            status={passkeys.status}
            message={passkeys.status === "error" ? passkeys.message : undefined}
            onRetry={reloadPasskeys}
            rows={1}
          />
        ) : passkeys.value.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-3.5 text-sm text-muted-foreground">
            目前尚未註冊 Passkey。
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {passkeys.value.map((passkey, index) => (
              <CardItem key={passkey.id} index={index}>
                <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {passkey.deviceType === "multiDevice" ? "可同步 Passkey" : "裝置 Passkey"}
                      {passkey.backedUp && <StatusBadge label="已備份" tone="good" />}
                    </p>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                      建立於 {formatDate(passkey.createdAt)}
                      {passkey.lastUsedAt && ` · 最近使用 ${formatDate(passkey.lastUsedAt)}`}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setPending({ kind: "passkey", id: passkey.id })}
                  >
                    撤銷
                  </Button>
                </div>
              </CardItem>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[13px] text-muted-foreground">
          撤銷 Passkey 不會結束已建立的登入；需要時請在下方撤銷登入紀錄。
        </p>
      </section>

      <section className="mt-8" aria-labelledby="linked-accounts">
        <h2 id="linked-accounts" className="text-sm font-semibold">
          連結的帳號
        </h2>
        <p className="mt-0.5 mb-3 text-[13px] text-muted-foreground">
          連結後可以用 GitHub 或 Discord 登入。連結需要近期登入。
        </p>
        {identities.status !== "ready" || providers.status !== "ready" ? (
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
            onRetry={reloadIdentities}
            rows={2}
          />
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {providers.value.map(({ provider, configured }) => {
              const identity = identities.value.find((item) => item.provider === provider);
              return (
                <li key={provider} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                    <ProviderIcon provider={provider} className="size-[18px]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{providerLabel[provider]}</p>
                    <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                      {identity
                        ? `@${identity.username} · 連結於 ${formatDate(identity.createdAt)}`
                        : configured
                          ? "尚未連結"
                          : "伺服器尚未開放"}
                    </p>
                  </div>
                  {identity ? (
                    <Button
                      variant="ghost"
                      className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setPending({ kind: "identity", provider })}
                    >
                      解除連結
                    </Button>
                  ) : (
                    configured && (
                      <Button
                        variant="outline"
                        className="rounded-full"
                        disabled={linking !== null}
                        onClick={() => void link(provider)}
                      >
                        {linking === provider && <Loader2 className="animate-spin" />}
                        連結
                      </Button>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-8" aria-labelledby="active-sessions">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id="active-sessions" className="text-sm font-semibold">
            有效登入
          </h2>
          {sessions.status === "ready" && sessions.value.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => setPending({ kind: "all-sessions" })}
            >
              <LogOut />
              撤銷全部
            </Button>
          )}
        </div>
        {sessions.status !== "ready" ? (
          <DataState
            status={sessions.status}
            message={sessions.status === "error" ? sessions.message : undefined}
            onRetry={reloadSessions}
            rows={2}
          />
        ) : sessions.value.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-3.5 text-sm text-muted-foreground">
            目前沒有有效的登入紀錄。
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border bg-card">
            {(allSessions ? sessions.value : sessions.value.slice(0, 3)).map((session, index) => {
              return (
                <CardItem key={session.id} index={index}>
                  <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {authMethodLabels[session.authMethod]}
                        {session.current && <StatusBadge label="目前登入" tone="good" />}
                      </p>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        登入 {formatShortDate(session.createdAt)} · 到期{" "}
                        {formatShortDate(session.expiresAt)}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setPending({ kind: "session", session })}
                    >
                      撤銷
                    </Button>
                  </div>
                </CardItem>
              );
            })}
          </ul>
        )}
        {sessions.status === "ready" && sessions.value.length > 3 && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 rounded-full text-muted-foreground"
            onClick={() => setAllSessions((open) => !open)}
          >
            {allSessions ? "只顯示最近 3 筆" : `顯示其餘 ${sessions.value.length - 3} 筆`}
          </Button>
        )}
      </section>

      <div className="mt-8">
        <NotConnected
          title="其他安全設定尚未連接"
          description="驗證器、復原碼與裝置識別目前不可用。"
        />
      </div>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void confirmPending()}
        title={
          pending?.kind === "identity"
            ? `解除 ${providerLabel[pending.provider]} 連結？`
            : pending?.kind === "passkey"
              ? "撤銷這把 Passkey？"
              : pending?.kind === "all-sessions"
                ? "撤銷全部登入？"
                : "撤銷這筆登入？"
        }
        description={
          pending?.kind === "identity"
            ? "解除後不能再用這個帳號登入；已建立的登入不受影響，之後可以重新連結。"
            : pending?.kind === "passkey"
              ? "撤銷後不能再用它登入；已建立的登入不受影響。"
              : pending?.kind === "all-sessions"
                ? "所有裝置都會被登出，包含目前這個瀏覽器，需要重新登入。"
                : pending?.kind === "session" && pending.session.current
                  ? "這是目前的登入；撤銷後會立即登出。"
                  : "該裝置下次操作時需要重新登入。"
        }
        confirmLabel={
          pending?.kind === "all-sessions"
            ? "確認全部撤銷"
            : pending?.kind === "identity"
              ? "確認解除"
              : "確認撤銷"
        }
      />
    </>
  );
}
