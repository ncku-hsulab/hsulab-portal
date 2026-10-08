import { Download, Eye, EyeOff, Loader2, PencilLine, RefreshCw, ShieldOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Group, SaveBar, SubHeader } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import {
  changeCredential,
  getSso,
  revealSecret,
  saveSso,
  type SsoSettings,
  type SsoView,
} from "../sso-client";
import { CopyRow, listClass } from "./app-shared";
import {
  initialSettings,
  normalizedSettings,
  settingsComplete,
  SsoSettingsForm,
} from "./sso-settings-form";

function download(value: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([value], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Notice({ tone = "muted", children }: { tone?: "muted" | "warn"; children: string }) {
  return (
    <p
      className={cn(
        "mb-5 rounded-2xl px-4 py-3 text-sm",
        tone === "warn" ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}

/**
 * SSO for one app, as two pages: what to copy into the other application (with the secret
 * behind re-verification), and the connection settings themselves.
 */
export function SsoPage({
  app,
  editing,
  back,
  goEdit,
  onChange,
  onBusyChange,
}: {
  app: AdminApp;
  editing: boolean;
  back: () => void;
  goEdit: () => void;
  onChange: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const reauth = useReauth();
  const [view, setView] = useState<SsoView | null>(null);
  const [draft, setDraft] = useState<SsoSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [secret, setSecret] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"rotate" | "revoke" | null>(null);
  const lifetime = useRef<AbortController | null>(null);
  const secretRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void getSso(app.id, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setView(value);
        setDraft(value.settings ?? initialSettings(app.type === "SAML" ? "SAML" : "OIDC"));
        setError("");
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause, "無法載入 SSO 設定。"));
      });
    return () => {
      controller.abort();
      secretRequest.current?.abort();
    };
  }, [app.id, app.type, revision]);
  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  // The secret disappears after a minute, or as soon as the window loses focus.
  useEffect(() => {
    const hide = () => {
      secretRequest.current?.abort();
      setSecret(null);
    };
    const visibility = () => {
      if (document.hidden) hide();
    };
    const timeout = secret ? setTimeout(hide, 60_000) : undefined;
    window.addEventListener("blur", hide);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("blur", hide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [secret]);

  async function run(action: () => Promise<SsoView>, done: string) {
    setBusy(true);
    secretRequest.current?.abort();
    setSecret(null);
    const controller = lifetime.current;
    try {
      const updated = await reauth(() => {
        if (controller?.signal.aborted) throw new ReauthCancelled();
        return action();
      });
      if (controller?.signal.aborted) return false;
      setView(updated);
      setDraft(updated.settings);
      setConfirm(null);
      setError("");
      onChange();
      toast.success(done);
      return true;
    } catch (cause) {
      if (!(cause instanceof ReauthCancelled) && !controller?.signal.aborted)
        setError(errorMessage(cause, "暫時無法更新 SSO 設定。"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function showSecret() {
    if (!view) return;
    const owner = lifetime.current;
    setBusy(true);
    try {
      const value = await reauth(() => {
        if (owner?.signal.aborted) throw new ReauthCancelled();
        // Passkey verification may blur the window. Use a fresh controller on the retry.
        const controller = new AbortController();
        secretRequest.current?.abort();
        secretRequest.current = controller;
        return revealSecret(app.id, view.version, controller.signal);
      });
      if (
        !owner?.signal.aborted &&
        !secretRequest.current?.signal.aborted &&
        !document.hidden &&
        document.hasFocus()
      )
        setSecret(value);
    } catch (cause) {
      if (
        !owner?.signal.aborted &&
        !secretRequest.current?.signal.aborted &&
        !(cause instanceof ReauthCancelled)
      )
        setError(errorMessage(cause, "無法查看 secret。"));
    } finally {
      setBusy(false);
    }
  }

  const errorBox = error && (
    <div role="alert" className="mb-5 grid gap-3 rounded-2xl bg-destructive/10 px-4 py-3 text-sm">
      <span className="text-destructive">{error}</span>
      <Button
        variant="outline"
        className="w-fit rounded-full"
        disabled={busy}
        onClick={() => {
          setSecret(null);
          setRevision((value) => value + 1);
        }}
      >
        重新載入
      </Button>
    </div>
  );
  const loading = !view && !error && (
    <div className="grid gap-3">
      {[0, 1, 2].map((key) => (
        <Skeleton key={key} className="h-16 rounded-2xl" />
      ))}
    </div>
  );

  if (editing)
    return (
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!view || !draft) return;
          if (
            await run(
              () => saveSso(app.id, view.version, normalizedSettings(draft)),
              "已儲存接入設定",
            )
          )
            back();
        }}
      >
        <SubHeader
          back="SSO 設定"
          onBack={back}
          title="接入設定"
          info="只影響這個應用的登入；NAS 既有帳號、密碼、群組與檔案不會變更。"
        />
        {errorBox}
        {loading}
        {view && !view.available && (
          <Notice tone="warn">伺服器尚未完成此協定的設定，暫時無法儲存。</Notice>
        )}
        {view?.source === "deployment" && (
          <Notice>目前沿用部署設定；儲存後改由這裡管理這個應用。</Notice>
        )}
        {draft && <SsoSettingsForm value={draft} onChange={setDraft} disabled={busy} />}
        <SaveBar
          label="儲存"
          busy={busy}
          disabled={
            !view?.available ||
            !draft ||
            !settingsComplete(draft) ||
            // Unchanged settings only need saving to take them over from the deployment.
            (view.source === "database" &&
              JSON.stringify(normalizedSettings(draft)) === JSON.stringify(view.settings))
          }
        />
      </form>
    );

  const settings = view?.settings ?? null;
  return (
    <>
      <SubHeader
        back={app.name}
        onBack={back}
        title="SSO 設定"
        info="把下方的值填入目的應用。只影響這個應用的登入。"
      />
      {errorBox}
      {loading}
      {view && (
        <>
          {view.revoked && (
            <Notice tone="warn">
              憑證已撤銷，應用已停用。重新產生後更新目的應用，再手動啟用。
            </Notice>
          )}
          {!view.available && (
            <Notice tone="warn">伺服器尚未完成此協定的設定，暫時無法變更。</Notice>
          )}

          {!settings ? (
            <div className="mb-6 flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-10 text-center">
              <p className="font-medium">尚未設定接入方式</p>
              <p className="mt-1 mb-5 text-sm text-muted-foreground">
                {app.type === "OIDC" ? "先填寫回呼網址。" : "先匯入 SP metadata。"}
              </p>
              <Button className="rounded-full" disabled={!view.available} onClick={goEdit}>
                <PencilLine />
                開始設定
              </Button>
            </div>
          ) : settings.type === "OIDC" ? (
            <>
              <Group title="填入目的應用">
                <ul className={listClass}>
                  <CopyRow label="Issuer" value={view.issuer} />
                  <CopyRow label="Discovery URL" value={view.discoveryUrl} />
                  <CopyRow label="Client ID" value={view.clientId} />
                  <CopyRow label="Redirect URI" value={settings.redirectUris.join("\n")} />
                </ul>
              </Group>
              <Group
                title="Client secret"
                info="查看需要重新驗證身分並留下稽核紀錄；60 秒或離開視窗後自動隱藏。複製後請自行清除剪貼簿。"
              >
                {view.hasSecret ? (
                  <ul className={listClass}>
                    {secret !== null && <CopyRow label="Client secret" value={secret} />}
                    <li>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={secret === null ? showSecret : () => setSecret(null)}
                        className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-[15px] font-medium hover:bg-muted disabled:opacity-50"
                      >
                        {busy ? (
                          <Loader2 className="size-4 animate-spin" aria-hidden />
                        ) : secret === null ? (
                          <Eye className="size-4" aria-hidden />
                        ) : (
                          <EyeOff className="size-4" aria-hidden />
                        )}
                        {secret === null ? "驗證身分並查看" : "隱藏"}
                      </button>
                    </li>
                  </ul>
                ) : (
                  <p className="rounded-2xl bg-card px-4 py-4 text-sm text-muted-foreground">
                    {view.revoked ? "已撤銷" : "公開 client 不使用 secret"}
                  </p>
                )}
              </Group>
              <Group title="其他參數" info="目的應用須支援 Authorization Code 與 PKCE S256。">
                <ul className={listClass}>
                  <CopyRow label="JWKS URL" value={view.jwksUrl} />
                  <CopyRow label="Client 驗證方式" value={settings.authMethod} />
                  <CopyRow label="Scopes" value={settings.scopes.join(" ")} />
                  <CopyRow label="ID token 簽章" value={settings.signingAlgorithm} />
                  <CopyRow label="帳號欄位" value="preferred_username" />
                  {!!settings.postLogoutRedirectUris.length && (
                    <CopyRow
                      label="登出回呼網址"
                      value={settings.postLogoutRedirectUris.join("\n")}
                    />
                  )}
                </ul>
              </Group>
            </>
          ) : (
            <>
              <Group title="填入目的應用">
                <ul className={listClass}>
                  <CopyRow label="IdP Entity ID" value={view.entityId} />
                  <CopyRow label="SSO URL（HTTP-Redirect）" value={view.ssoUrl} />
                  <CopyRow label="IdP Metadata URL" value={view.metadataUrl} />
                  <CopyRow label="NameID" value={settings.nameId} />
                </ul>
              </Group>
              <Group
                title="簽章憑證"
                info="SAML 以公開憑證建立信任，不使用 client secret；IdP 私鑰保留在伺服器、無法下載。"
              >
                <ul className={listClass}>
                  <CopyRow label="SHA-256 指紋" value={view.certificateFingerprint} />
                  {view.certificateExpiresAt && (
                    <li className="flex min-h-14 items-center px-4 py-2.5">
                      <span>
                        <span className="block text-[12px] text-muted-foreground">有效期限</span>
                        <span className="text-[14px]">
                          {new Date(view.certificateExpiresAt).toLocaleDateString()}
                        </span>
                      </span>
                    </li>
                  )}
                </ul>
                <div className="mt-3 flex flex-wrap gap-2">
                  {view.certificatePem && (
                    <Button
                      variant="outline"
                      className="rounded-full"
                      onClick={() =>
                        download(
                          view.certificatePem!,
                          `${app.slug}-idp.pem`,
                          "application/x-pem-file",
                        )
                      }
                    >
                      <Download />
                      公開憑證
                    </Button>
                  )}
                  {view.metadataXml && (
                    <Button
                      variant="outline"
                      className="rounded-full"
                      onClick={() =>
                        download(
                          view.metadataXml!,
                          `${app.slug}-idp-metadata.xml`,
                          "application/samlmetadata+xml",
                        )
                      }
                    >
                      <Download />
                      IdP metadata
                    </Button>
                  )}
                </div>
              </Group>
            </>
          )}

          {settings && (
            <>
              <Group title="設定">
                <ul className={listClass}>
                  <li>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSecret(null);
                        goEdit();
                      }}
                      className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-[15px] font-medium hover:bg-muted"
                    >
                      <PencilLine className="size-4" aria-hidden />
                      編輯接入設定
                    </button>
                  </li>
                </ul>
              </Group>
              <Group title="憑證">
                <ul className={listClass}>
                  {(settings.type === "SAML" || settings.authMethod !== "none") && (
                    <li>
                      <button
                        type="button"
                        disabled={busy || !view.available}
                        onClick={() => setConfirm("rotate")}
                        className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-[15px] font-medium hover:bg-muted disabled:opacity-50"
                      >
                        <RefreshCw className="size-4" aria-hidden />
                        重新產生{app.type === "OIDC" ? " secret" : "簽章憑證"}
                      </button>
                    </li>
                  )}
                  <li>
                    <button
                      type="button"
                      disabled={busy || view.revoked || !view.available}
                      onClick={() => setConfirm("revoke")}
                      className="flex min-h-14 w-full items-center gap-3 px-4 text-left text-[15px] font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <ShieldOff className="size-4" aria-hidden />
                      撤銷登入憑證
                    </button>
                  </li>
                </ul>
              </Group>
            </>
          )}

          <ConfirmDialog
            open={confirm !== null}
            onOpenChange={(open) => !open && setConfirm(null)}
            busy={busy}
            destructive
            title={confirm === "revoke" ? "撤銷這個應用的登入憑證？" : "重新產生憑證？"}
            description={
              confirm === "revoke"
                ? "立即停止用於新的登入，應用也會停用。NAS 帳號與資料不會刪除。"
                : app.type === "OIDC"
                  ? "舊 secret 立即失效，請把新的 secret 更新到目的應用。"
                  : "舊簽章憑證立即停用，請把新的公開憑證更新到目的應用。"
            }
            confirmLabel={confirm === "revoke" ? "撤銷" : "重新產生"}
            onConfirm={() => {
              if (confirm)
                void run(
                  () => changeCredential(app.id, view.version, confirm),
                  confirm === "revoke" ? "已撤銷" : "已重新產生",
                );
            }}
          />
        </>
      )}
    </>
  );
}
