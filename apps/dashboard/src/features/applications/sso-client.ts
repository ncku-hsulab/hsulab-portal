import { jsonBody, request } from "@/api/client";
import { choice, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type SsoSettings = components["schemas"]["ApplicationSsoSettings"];
export type SsoView = components["schemas"]["ApplicationSso"];
const nullable = (value: unknown) => (value === null ? null : text(value));
export function parseSettings(value: unknown): SsoSettings {
  const item = record(value);
  if (item.type === "SAML")
    return {
      type: "SAML",
      spMetadata: text(item.spMetadata),
      nameId: choice(item.nameId, ["subject", "username", "email"]),
      encrypted: boolean(item.encrypted),
    };
  return {
    type: choice(item.type, ["OIDC"]),
    redirectUris: items(item.redirectUris, text),
    postLogoutRedirectUris: items(item.postLogoutRedirectUris, text),
    authMethod: choice(item.authMethod, ["none", "client_secret_basic", "client_secret_post"]),
    pkceRequired: item.pkceRequired === undefined ? true : boolean(item.pkceRequired),
    signingAlgorithm: choice(item.signingAlgorithm, ["ES256", "RS256"]),
    scopes: items(item.scopes, (scope) =>
      choice(scope, ["openid", "profile", "email", "roles", "offline_access"]),
    ),
  };
}
function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Invalid SSO response");
  return value;
}
function parseView(value: unknown): SsoView {
  const item = record(value);
  if (!Number.isInteger(item.version)) throw new Error("Invalid SSO version");
  return {
    version: item.version as number,
    source: choice(item.source, ["database", "deployment", "unconfigured"]),
    available: boolean(item.available),
    revoked: boolean(item.revoked),
    hasSecret: boolean(item.hasSecret),
    settings: item.settings === null ? null : parseSettings(item.settings),
    issuer: text(item.issuer),
    discoveryUrl: nullable(item.discoveryUrl),
    jwksUrl: nullable(item.jwksUrl),
    clientId: nullable(item.clientId),
    metadataUrl: nullable(item.metadataUrl),
    entityId: nullable(item.entityId),
    ssoUrl: nullable(item.ssoUrl),
    certificatePem: nullable(item.certificatePem),
    certificateFingerprint: nullable(item.certificateFingerprint),
    certificateExpiresAt: nullable(item.certificateExpiresAt),
    metadataXml: nullable(item.metadataXml),
  };
}
const path = (id: string) => `/admin/apps/${encodeURIComponent(id)}/sso`;
export async function getSso(id: string, signal?: AbortSignal): Promise<SsoView> {
  return parseView(await request(path(id), { signal }));
}
export async function saveSso(
  id: string,
  version: number,
  settings: SsoSettings,
): Promise<SsoView> {
  return parseView(await request(path(id), jsonBody("PUT", { version, settings })));
}
export async function changeCredential(
  id: string,
  version: number,
  operation: "rotate" | "revoke",
): Promise<SsoView> {
  return parseView(await request(`${path(id)}/${operation}`, jsonBody("POST", { version })));
}
/** Plaintext is held by the open component only; never put it in Query or persistent storage. */
export async function revealSecret(
  id: string,
  version: number,
  signal?: AbortSignal,
): Promise<string> {
  return text(
    record(
      await request(`${path(id)}/secret`, {
        ...jsonBody("POST", { version }),
        signal,
        invalidate: false,
      }),
    ).secret,
  );
}
