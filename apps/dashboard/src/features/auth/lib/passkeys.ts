import {
  getPasskeyLoginOptions,
  getPasskeyRegistrationOptions,
  getReauthPasskeyOptions,
  verifyPasskeyLogin,
  verifyPasskeyRegistration,
  verifyReauthPasskey,
} from "@/api/client";
import type { Me, Passkey, ReauthResult } from "@/api/contract";
import { errorMessage, UserFacingError } from "@/lib/errors";

function ensureWebAuthn(): void {
  if (
    !window.isSecureContext ||
    typeof PublicKeyCredential === "undefined" ||
    typeof PublicKeyCredential.parseRequestOptionsFromJSON !== "function" ||
    typeof PublicKeyCredential.parseCreationOptionsFromJSON !== "function"
  ) {
    throw new UserFacingError(
      "此瀏覽器尚未支援所需的 Passkey 功能；請改用電子郵件登入或更新瀏覽器。",
    );
  }
}

function credentialJSON(value: Credential | null): PublicKeyCredentialJSON {
  if (!(value instanceof PublicKeyCredential)) throw new UserFacingError("未取得 Passkey 憑證。");
  return value.toJSON();
}

export async function loginWithPasskey(): Promise<Me> {
  ensureWebAuthn();
  const { challengeId, options } = await getPasskeyLoginOptions();
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
    options as PublicKeyCredentialRequestOptionsJSON,
  );
  const credential = credentialJSON(await navigator.credentials.get({ publicKey }));
  return verifyPasskeyLogin(challengeId, credential);
}

/**
 * Passkey autofill: while the sign-in field is focused, the browser lists every account on
 * this device that has a Passkey for this site, and the person picks one there.
 * Resolves with the signed-in account, or null when unsupported, unavailable or aborted:
 * it is opportunistic, so only a failure after someone picked an account is reported.
 * The challenge lives two minutes, so the caller re-arms it on a timer.
 */
export async function conditionalPasskeyLogin(signal: AbortSignal): Promise<Me | null> {
  if (
    !window.isSecureContext ||
    typeof PublicKeyCredential === "undefined" ||
    typeof PublicKeyCredential.parseRequestOptionsFromJSON !== "function" ||
    !(await PublicKeyCredential.isConditionalMediationAvailable?.())
  )
    return null;
  let issued: Awaited<ReturnType<typeof getPasskeyLoginOptions>>;
  try {
    issued = await getPasskeyLoginOptions();
  } catch {
    return null;
  }
  if (signal.aborted) return null;
  const { challengeId, options } = issued;
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
    options as PublicKeyCredentialRequestOptionsJSON,
  );
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({ publicKey, mediation: "conditional", signal });
  } catch (error) {
    if (signal.aborted) return null;
    throw error;
  }
  return verifyPasskeyLogin(challengeId, credentialJSON(credential));
}

export async function registerPasskey(): Promise<Passkey> {
  ensureWebAuthn();
  const { challengeId, options } = await getPasskeyRegistrationOptions();
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
    options as PublicKeyCredentialCreationOptionsJSON,
  );
  // Security keys only get a PRF (hmac-secret) when asked at creation; it lets this Passkey
  // keep the NAS password's encrypted copy. Authenticators without it ignore the request.
  publicKey.extensions = { ...publicKey.extensions, prf: {} };
  const credential = credentialJSON(await navigator.credentials.create({ publicKey }));
  return verifyPasskeyRegistration(challengeId, credential);
}

/** Proves it is still this account with one of its own Passkeys (re-verification). */
export async function reverifyWithPasskey(): Promise<ReauthResult> {
  ensureWebAuthn();
  const { challengeId, options } = await getReauthPasskeyOptions();
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
    options as PublicKeyCredentialRequestOptionsJSON,
  );
  const credential = credentialJSON(await navigator.credentials.get({ publicKey }));
  return verifyReauthPasskey(challengeId, credential);
}

/** Browser WebAuthn failures arrive as English DOMExceptions; say what happened in Chinese. */
const passkeyFailures: Record<string, string> = {
  NotAllowedError: "Passkey 操作已取消或逾時。",
  AbortError: "Passkey 操作已中止。",
  SecurityError:
    "目前的網址無法使用 Passkey。Passkey 需要以網域名稱開啟入口（本機開發請用 localhost，不能用 127.0.0.1 等 IP 位址）。",
  InvalidStateError: "這個裝置或密碼管理器已經註冊過此帳號的 Passkey。",
  NotSupportedError: "此裝置或瀏覽器不支援入口要求的 Passkey 類型。",
  ConstraintError: "此裝置無法完成使用者驗證；請確認已設定螢幕鎖定或生物辨識。",
};

export function passkeyError(error: unknown): string {
  if (error instanceof DOMException && passkeyFailures[error.name])
    return passkeyFailures[error.name];
  return errorMessage(error, "Passkey 操作暫時無法完成，請稍後再試或改用電子郵件登入。");
}
