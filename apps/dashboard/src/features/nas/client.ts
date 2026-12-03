import { jsonBody, request } from "@/api/client";
import { choice, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import type { SealedPassword } from "./vault-crypto";

export type NasAccount = components["schemas"]["NasAccount"];
export type NasOverview = components["schemas"]["NasOverview"];
const boolean = (value: unknown) => {
  if (typeof value !== "boolean") throw Error("Invalid NAS response");
  return value;
};
const integer = (value: unknown) => {
  if (typeof value !== "number" || !Number.isInteger(value)) throw Error("Invalid NAS response");
  return value;
};
function parseAccount(value: unknown): NasAccount {
  const item = record(value);
  return {
    userId: text(item.userId),
    username: text(item.username),
    tier: choice(item.tier, ["MEMBER", "ADMIN"]),
    status: choice(item.status, ["APPLYING", "ACTIVE", "DISABLED", "ERROR"]),
    version: integer(item.version),
    passwordSetAt: item.passwordSetAt === null ? null : text(item.passwordSetAt),
    errorCode: item.errorCode === null ? null : text(item.errorCode),
  };
}
const links = (result: Record<string, unknown>) => ({
  dsmUrl: text(result.dsmUrl),
  smbPath: result.smbPath === null ? null : text(result.smbPath),
});
export async function getMyNas(signal?: AbortSignal) {
  const result = record(await request("/me/nas", { signal }));
  return {
    configured: boolean(result.configured),
    ...links(result),
    account: result.account === null ? null : parseAccount(result.account),
  };
}
export async function getNasOverview(signal?: AbortSignal): Promise<NasOverview> {
  const result = record(await request("/admin/nas", { signal }));
  const app = result.app === null ? null : record(result.app);
  return {
    configured: boolean(result.configured),
    ...links(result),
    clientId: text(result.clientId),
    automaticSync: boolean(result.automaticSync),
    app: app && {
      id: text(app.id),
      enabled: boolean(app.enabled),
      clientId: text(app.clientId),
      roles: items(app.roles, (value) => {
        const role = record(value);
        return { key: text(role.key), label: text(role.label) };
      }),
    },
    groups: items(result.groups, (value) => {
      const group = record(value);
      return {
        tier: choice(group.tier, ["MEMBER", "ADMIN"]),
        groups: items(group.groups, text),
        accounts: integer(group.accounts),
      };
    }),
    connector: result.connector === null ? null : text(result.connector),
    items: items(result.items, (value) => {
      const item = record(value);
      return {
        ...parseAccount(item),
        displayName: text(item.displayName),
        portalUsername: text(item.portalUsername),
        userStatus: choice(item.userStatus, ["PENDING", "ACTIVE", "DISABLED"]),
      };
    }),
  };
}
/**
 * Sets the SMB password. With `vault` (the encrypted copy and the Passkey assertion that sealed
 * it) the copy is stored in the same request, and that one assertion is also the re-check.
 */
export async function changeNasPassword(
  account: NasAccount,
  password: string,
  vault?: { challengeId: string; credential: PublicKeyCredentialJSON; sealed: SealedPassword },
): Promise<NasAccount> {
  return parseAccount(
    await request("/me/nas/password", {
      ...jsonBody("PUT", { version: account.version, password, ...(vault && { vault }) }),
      invalidate: false,
    }),
  );
}
export async function checkNasPassword(
  password: string,
): Promise<components["schemas"]["NasPasswordStrength"]> {
  const item = record(
    await request("/me/nas/password-strength", {
      ...jsonBody("POST", { password }),
      invalidate: false,
    }),
  );
  if (typeof item.entropy !== "number" || !Number.isFinite(item.entropy))
    throw Error("Invalid NAS strength");
  return {
    score: integer(item.score),
    entropy: item.entropy,
    acceptable: boolean(item.acceptable),
  };
}
export const nasStatus = {
  APPLYING: "套用中",
  ACTIVE: "已啟用",
  DISABLED: "已停用",
  ERROR: "設定失敗",
} as const;

export type VaultOptions = {
  challengeId: string;
  options: PublicKeyCredentialRequestOptionsJSON;
  salts: { credentialId: string; prfSalt: string }[];
};
function parseVaultOptions(value: unknown): VaultOptions {
  const item = record(value);
  const options = record(item.options);
  text(options.challenge);
  return {
    challengeId: text(item.challengeId),
    options: options as unknown as PublicKeyCredentialRequestOptionsJSON,
    salts: items(item.salts, (salt) => {
      const entry = record(salt);
      return { credentialId: text(entry.credentialId), prfSalt: text(entry.prfSalt) };
    }),
  };
}
function parseSealed(value: unknown): SealedPassword {
  const item = record(value);
  return {
    ciphertext: text(item.ciphertext),
    iv: text(item.iv),
    prfSalt: text(item.prfSalt),
    wrappedKey: text(item.wrappedKey),
    wrapIv: text(item.wrapIv),
  };
}
const post = (path: string, body?: unknown) =>
  request(path, { ...jsonBody("POST", body ?? {}), invalidate: false });
export const getVaultOptions = async () =>
  parseVaultOptions(await post("/me/nas/password/vault/options"));
export async function saveVault(input: {
  challengeId: string;
  credential: PublicKeyCredentialJSON;
  version: number;
  sealed: SealedPassword;
}): Promise<void> {
  await request("/me/nas/password/vault", { ...jsonBody("PUT", input), invalidate: false });
}
export const getRevealOptions = async () =>
  parseVaultOptions(await post("/me/nas/password/reveal/options"));
export const revealSealed = async (challengeId: string, credential: PublicKeyCredentialJSON) =>
  parseSealed(await post("/me/nas/password/reveal", { challengeId, credential }));
