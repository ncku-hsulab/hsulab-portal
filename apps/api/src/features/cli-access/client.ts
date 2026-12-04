import type { ClientMetadata } from "oidc-provider";
import type { Config } from "../../lib/config.ts";

/**
 * The built-in `hsulab` command-line client: a public native OAuth client that signs in through
 * the browser (loopback redirect) or the device authorization grant. It is a constant, not an
 * Application row, so no administrator or member can edit or impersonate it.
 */
export const CLI_CLIENT_ID = "hsulab-cli";
export const CLI_SESSION_SECONDS = 60 * 60 * 24 * 30;
export const CLI_ACCESS_TOKEN_SECONDS = 300;
export const CLI_DEVICE_CODE_SECONDS = 600;
export const CLI_POLL_INTERVAL_SECONDS = 5;

export const cliClientMetadata: ClientMetadata = {
  client_id: CLI_CLIENT_ID,
  client_name: "HsuLab CLI",
  application_type: "native",
  token_endpoint_auth_method: "none",
  grant_types: [
    "authorization_code",
    "refresh_token",
    "urn:ietf:params:oauth:grant-type:device_code",
    // Automation test accounts only (features/automation): a signed challenge, no browser.
    "urn:hsulab:params:oauth:grant-type:automation-key",
  ],
  response_types: ["code"],
  // Native clients may use any loopback port with these paths (RFC 8252 §7.3).
  redirect_uris: ["http://127.0.0.1/callback", "http://[::1]/callback"],
  scope: "openid profile email roles offline_access",
  id_token_signed_response_alg: "ES256",
  require_pkce: true,
};

/** The Portal API audience: `${PUBLIC_ORIGIN}/api`. */
export function portalResource(config: Pick<Config, "PUBLIC_ORIGIN">): string {
  return `${new URL(config.PUBLIC_ORIGIN).origin}/api`;
}

/** The website API audience, only when the deployment configures one. */
export function websiteResource(config: Pick<Config, "WEBSITE_API_RESOURCE">): string | null {
  return config.WEBSITE_API_RESOURCE ?? null;
}

/** Resource indicators the CLI may request access tokens for. */
export function cliResources(config: Pick<Config, "PUBLIC_ORIGIN" | "WEBSITE_API_RESOURCE">) {
  const website = websiteResource(config);
  return website ? [portalResource(config), website] : [portalResource(config)];
}

/** Session list label: `HsuLab CLI (<device name>)`, with the name stripped of control text. */
export function cliSessionLabel(deviceName: unknown): string {
  const name = sanitizeDeviceName(deviceName);
  return name ? `HsuLab CLI (${name})` : "HsuLab CLI";
}

/** Printable text only (no control, format or bidi characters), whitespace collapsed, ≤ 64. */
export function sanitizeDeviceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const name = [...cleaned].slice(0, 64).join("").trim();
  return name || null;
}
