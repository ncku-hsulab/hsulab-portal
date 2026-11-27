import { Field, RoleChips } from "@/components/settings-page";
import { ChoiceList } from "@/components/settings-page";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { SsoSettings } from "../sso-client";

export function initialSettings(type: "OIDC" | "SAML"): SsoSettings {
  return type === "OIDC"
    ? {
        type,
        redirectUris: [],
        postLogoutRedirectUris: [],
        authMethod: "client_secret_basic",
        pkceRequired: true,
        signingAlgorithm: "ES256",
        scopes: ["openid", "profile", "email"],
      }
    : { type, spMetadata: "", nameId: "subject", encrypted: false };
}

// Preserve blank lines while typing; normalize only when submitting the form.
const lines = (text: string) => text.split(/\r?\n/);
export function normalizedSettings(value: SsoSettings): SsoSettings {
  return value.type === "SAML"
    ? value
    : {
        ...value,
        redirectUris: value.redirectUris.map((line) => line.trim()).filter(Boolean),
        postLogoutRedirectUris: value.postLogoutRedirectUris
          .map((line) => line.trim())
          .filter(Boolean),
      };
}

/** Whether the form can be saved as it stands. */
export function settingsComplete(value: SsoSettings): boolean {
  return value.type === "SAML"
    ? value.spMetadata.trim().length > 0
    : value.redirectUris.some((line) => line.trim());
}

const textareaClass = "rounded-xl bg-card font-mono text-[13px] leading-6";
const scopes = ["openid", "profile", "email", "roles", "offline_access"] as const;

/** How another application connects to this portal: OIDC client or SAML service provider. */
export function SsoSettingsForm({
  value,
  onChange,
  disabled = false,
  redirectPlaceholder = "https://nas.hsulab.net/",
}: {
  value: SsoSettings;
  onChange: (value: SsoSettings) => void;
  disabled?: boolean;
  /** An example callback, e.g. from the route the app is for. */
  redirectPlaceholder?: string;
}) {
  return (
    <fieldset disabled={disabled} className="m-0 grid min-w-0 gap-6 border-0 p-0">
      <legend className="sr-only">{value.type} 接入設定</legend>
      {value.type === "OIDC" ? (
        <>
          <Field
            id="sso-redirect"
            label="Redirect URI"
            info="應用實際的回呼網址，每行一個；必須完全相符，不接受萬用字元。"
          >
            <Textarea
              id="sso-redirect"
              required
              rows={3}
              placeholder={redirectPlaceholder}
              value={value.redirectUris.join("\n")}
              onChange={(event) => onChange({ ...value, redirectUris: lines(event.target.value) })}
              className={textareaClass}
            />
          </Field>
          <Field id="sso-logout" label="登出回呼網址（選填）" info="每行一個。">
            <Textarea
              id="sso-logout"
              rows={2}
              value={value.postLogoutRedirectUris.join("\n")}
              onChange={(event) =>
                onChange({ ...value, postLogoutRedirectUris: lines(event.target.value) })
              }
              className={textareaClass}
            />
          </Field>
          <Field
            label="Client 驗證方式"
            info="機密 client 用 secret 換取 token；公開 client（例如手機或前端應用）沒有 secret，也不能取得 refresh token。"
          >
            <ChoiceList
              name="sso-auth"
              value={value.authMethod}
              onChange={(method) =>
                onChange({
                  ...value,
                  authMethod: method,
                  pkceRequired: method === "none" ? true : value.pkceRequired,
                  scopes:
                    method === "none"
                      ? value.scopes.filter((scope) => scope !== "offline_access")
                      : value.scopes,
                })
              }
              options={[
                { value: "client_secret_basic", label: "機密 client", hint: "HTTP Basic" },
                { value: "client_secret_post", label: "機密 client", hint: "POST body" },
                { value: "none", label: "公開 client", hint: "無 secret" },
              ]}
            />
          </Field>
          <label
            htmlFor="sso-pkce"
            className="flex min-h-16 items-center gap-3 rounded-2xl bg-card px-4 py-3"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">要求 PKCE（強烈建議）</span>
              <span className="block text-[13px] text-muted-foreground">
                防止授權碼遭攔截。僅不支援 PKCE 的機密應用可關閉，且回呼必須使用 HTTPS；公開 client
                必須啟用。
              </span>
            </span>
            <Switch
              id="sso-pkce"
              checked={value.pkceRequired}
              disabled={value.authMethod === "none"}
              onCheckedChange={(pkceRequired) => onChange({ ...value, pkceRequired })}
            />
          </label>
          <Field label="ID token 簽章演算法" info="目的應用不支援 ES256 時改用 RS256。">
            <ChoiceList
              name="sso-alg"
              value={value.signingAlgorithm}
              onChange={(signingAlgorithm) => onChange({ ...value, signingAlgorithm })}
              options={[
                { value: "ES256", label: "ES256", hint: "建議" },
                { value: "RS256", label: "RS256" },
              ]}
            />
          </Field>
          <Field
            label="允許的 scopes"
            info="openid 必選。profile 提供 preferred_username；offline_access 需要機密 client。"
          >
            <RoleChips
              label="允許的 scopes"
              roles={scopes
                .filter((scope) => scope !== "offline_access" || value.authMethod !== "none")
                .map((scope) => ({ key: scope, label: scope }))}
              value={value.scopes}
              onChange={(next) =>
                onChange({
                  ...value,
                  // openid always stays on.
                  scopes: scopes.filter((scope) => scope === "openid" || next.includes(scope)),
                })
              }
            />
          </Field>
        </>
      ) : (
        <>
          <Field
            id="sso-sp-metadata"
            label="SP metadata XML"
            info="從目的應用匯出；須包含簽章憑證與單一 HTTP-POST ACS，登入要求必須簽署。"
          >
            <Textarea
              id="sso-sp-metadata"
              required
              rows={8}
              maxLength={12000}
              placeholder={'<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" …'}
              value={value.spMetadata}
              onChange={(event) => onChange({ ...value, spMetadata: event.target.value })}
              className={textareaClass}
            />
          </Field>
          <Field label="NameID 身份欄位" info="目的應用用來對應帳號的欄位。">
            <ChoiceList
              name="sso-nameid"
              value={value.nameId}
              onChange={(nameId) => onChange({ ...value, nameId })}
              options={[
                { value: "subject", label: "固定使用者 ID", hint: "建議，不會因改名改變" },
                { value: "username", label: "登入帳號", hint: "username" },
                { value: "email", label: "Email" },
              ]}
            />
          </Field>
          <label
            htmlFor="sso-encryption"
            className="flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl bg-card px-4 py-3"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium">加密 assertion</span>
              <span className="block text-[13px] text-muted-foreground">SP 須提供加密憑證</span>
            </span>
            <Switch
              id="sso-encryption"
              checked={value.encrypted}
              onCheckedChange={(encrypted) => onChange({ ...value, encrypted })}
            />
          </label>
        </>
      )}
    </fieldset>
  );
}
