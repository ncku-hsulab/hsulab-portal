import { FieldRow, Section, ToggleRow } from "@ncku-hsulab/ui/list";
import { Textarea } from "@ncku-hsulab/ui/textarea";
import { SelectRows, textareaControl } from "./app-shared";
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

const monoArea = `${textareaControl} font-mono text-[13px] leading-6 md:text-[13px]`;
const scopes = ["openid", "profile", "email", "roles", "offline_access"] as const;
type Scope = (typeof scopes)[number];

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
    <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
      <legend className="sr-only">{value.type} 登入設定</legend>
      {value.type === "OIDC" ? (
        <>
          <Section caption="回呼網址" info="每行一個，要和服務送出的網址完全相同，不能用萬用字元。">
            <FieldRow id="sso-redirect" label="Redirect URI" stacked>
              <Textarea
                id="sso-redirect"
                required
                rows={3}
                placeholder={redirectPlaceholder}
                value={value.redirectUris.join("\n")}
                onChange={(event) =>
                  onChange({ ...value, redirectUris: lines(event.target.value) })
                }
                className={monoArea}
              />
            </FieldRow>
            <FieldRow id="sso-logout" label="登出回呼（選填）" stacked>
              <Textarea
                id="sso-logout"
                rows={2}
                value={value.postLogoutRedirectUris.join("\n")}
                onChange={(event) =>
                  onChange({ ...value, postLogoutRedirectUris: lines(event.target.value) })
                }
                className={monoArea}
              />
            </FieldRow>
          </Section>
          <Section
            caption="Client 驗證"
            info="手機或前端應用選公開 client：沒有 secret 與 refresh token，必須使用 PKCE。其他服務選機密 client。"
          >
            <SelectRows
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
                { value: "client_secret_basic", label: "機密 client", detail: "HTTP Basic" },
                { value: "client_secret_post", label: "機密 client", detail: "POST body" },
                { value: "none", label: "公開 client", detail: "無 secret" },
              ]}
            />
            <ToggleRow
              label="每次登入都要強驗證"
              detail="即使已登入單一入口，也要再次使用 Passkey、驗證器或已啟用雙因素驗證的外部帳號。"
              checked={value.freshStrongAuth ?? false}
              disabled={disabled}
              onChange={(freshStrongAuth) => onChange({ ...value, freshStrongAuth })}
            />
            <ToggleRow
              label="要求 PKCE"
              detail="建議開啟"
              checked={value.pkceRequired}
              disabled={disabled || value.authMethod === "none"}
              onChange={(pkceRequired) => onChange({ ...value, pkceRequired })}
            />
          </Section>
          <Section caption="ID token 簽章" info="服務不支援 ES256 時改用 RS256。">
            <SelectRows
              name="sso-alg"
              value={value.signingAlgorithm}
              onChange={(signingAlgorithm) => onChange({ ...value, signingAlgorithm })}
              options={[
                { value: "ES256", label: "ES256", detail: "建議" },
                { value: "RS256", label: "RS256" },
              ]}
            />
          </Section>
          <Section
            caption="Scopes"
            info="openid 必選。profile 提供 preferred_username；offline_access 需要機密 client。"
          >
            <SelectRows<Scope>
              name="sso-scopes"
              multiple
              value={value.scopes}
              onChange={(next) =>
                onChange({
                  ...value,
                  // openid always stays on.
                  scopes: scopes.filter((scope) => scope === "openid" || next.includes(scope)),
                })
              }
              options={scopes
                .filter((scope) => scope !== "offline_access" || value.authMethod !== "none")
                .map((scope) => ({ value: scope, label: scope, disabled: scope === "openid" }))}
            />
          </Section>
        </>
      ) : (
        <>
          <Section
            caption="SP metadata"
            info="從服務匯出。要有簽章憑證與單一 HTTP-POST ACS，登入要求必須簽署。"
          >
            <FieldRow id="sso-sp-metadata" label="XML" stacked>
              <Textarea
                id="sso-sp-metadata"
                required
                rows={8}
                maxLength={12000}
                placeholder={'<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" …'}
                value={value.spMetadata}
                onChange={(event) => onChange({ ...value, spMetadata: event.target.value })}
                className={monoArea}
              />
            </FieldRow>
          </Section>
          <Section caption="NameID" info="服務用來對應帳號的欄位。">
            <SelectRows
              name="sso-nameid"
              value={value.nameId}
              onChange={(nameId) => onChange({ ...value, nameId })}
              options={[
                { value: "subject", label: "使用者 ID", detail: "建議，改名也不變" },
                { value: "username", label: "登入帳號" },
                { value: "email", label: "Email" },
              ]}
            />
          </Section>
          <Section label="加密">
            <ToggleRow
              label="加密 assertion"
              detail="SP 須提供加密憑證"
              checked={value.encrypted}
              disabled={disabled}
              onChange={(encrypted) => onChange({ ...value, encrypted })}
            />
          </Section>
        </>
      )}
    </fieldset>
  );
}
