import {
  getPasskeyLoginOptions,
  getPasskeyRegistrationOptions,
  verifyPasskeyLogin,
  verifyPasskeyRegistration,
} from "./api/client";
import type { Me } from "./api/contract";

function ensureWebAuthn(): void {
  if (
    !window.isSecureContext ||
    typeof PublicKeyCredential === "undefined" ||
    typeof PublicKeyCredential.parseRequestOptionsFromJSON !== "function" ||
    typeof PublicKeyCredential.parseCreationOptionsFromJSON !== "function"
  ) {
    throw new Error("此瀏覽器尚未支援所需的 Passkey 功能；請改用電子郵件登入或更新瀏覽器。");
  }
}

function credentialJSON(value: Credential | null): PublicKeyCredentialJSON {
  if (!(value instanceof PublicKeyCredential)) throw new Error("未取得 Passkey 憑證。");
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

export async function registerPasskey(): Promise<void> {
  ensureWebAuthn();
  const { challengeId, options } = await getPasskeyRegistrationOptions();
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
    options as PublicKeyCredentialCreationOptionsJSON,
  );
  const credential = credentialJSON(await navigator.credentials.create({ publicKey }));
  await verifyPasskeyRegistration(challengeId, credential);
}

export function passkeyError(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotAllowedError")
    return "Passkey 操作已取消或逾時。";
  return error instanceof Error ? error.message : "Passkey 操作暫時無法完成。";
}
