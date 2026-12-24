import { z } from "@hono/zod-openapi";
import { passkeyResponseSchema } from "../auth/passkey.ts";

export const nasAccountSchema = z
  .object({
    userId: z.uuid(),
    username: z.string(),
    tier: z.enum(["MEMBER", "ADMIN"]),
    status: z.enum(["APPLYING", "ACTIVE", "DISABLED", "ERROR"]),
    version: z.number().int(),
    passwordSetAt: z.iso.datetime().nullable(),
    errorCode: z.string().nullable(),
  })
  .openapi("NasAccount");
export const nasLinksSchema = {
  dsmUrl: z.url(),
  /** The personal SMB share, e.g. \\10.70.0.46\home; null until the NAS API is set up. */
  smbPath: z.string().nullable(),
};
export const nasOverviewSchema = z
  .object({
    configured: z.boolean(),
    automaticSync: z.boolean(),
    ...nasLinksSchema,
    /** The OIDC client DSM uses; the NAS app is created with it from the NAS settings. */
    clientId: z.string(),
    /** The NAS app in the directory, created from the NAS settings; null until then. */
    app: z
      .object({
        id: z.uuid(),
        enabled: z.boolean(),
        clientId: z.string(),
        /** Portal roles allowed to sign in to DSM (a NAS account is also required). */
        roles: z.array(z.object({ key: z.string(), label: z.string() })),
      })
      .nullable(),
    /** The DSM groups each NAS tier is placed in; Portal changes no other group. */
    groups: z.array(
      z.object({
        tier: z.enum(["MEMBER", "ADMIN"]),
        groups: z.array(z.string()),
        accounts: z.number().int(),
      }),
    ),
    /** The DSM account Portal signs in with to manage accounts; null until configured. */
    connector: z.string().nullable(),
    items: z.array(
      nasAccountSchema.extend({
        displayName: z.string(),
        portalUsername: z.string(),
        userStatus: z.enum(["PENDING", "ACTIVE", "DISABLED"]),
      }),
    ),
  })
  .openapi("NasOverview");
/** GET /me/nas/folders: only what the caller can open, their own `home` first. */
const nasFolderSchema = z
  .object({
    /** The SMB share name. */
    name: z.string(),
    /** The folder's description in DSM; empty when it has none. */
    description: z.string(),
    access: z.enum(["READ_WRITE", "READ_ONLY"]),
  })
  .openapi("NasFolder");
export const nasFoldersSchema = z
  .object({ folders: z.array(nasFolderSchema) })
  .openapi("NasFolders");
/** GET /me/machine-accounts/{machineId}: the caller's accounts there that Portal manages. */
export const machineAccountsSchema = z
  .object({
    accounts: z.array(
      z
        .object({
          service: z.enum(["smb"]),
          username: z.string(),
          /** The Portal page where the caller sets this account's password. */
          passwordUrl: z.url(),
          /** What the caller can open; null while the machine does not answer. */
          folders: z.array(nasFolderSchema).nullable(),
        })
        .openapi("MachineAccount"),
    ),
  })
  .openapi("MachineAccounts");
export const nasPasswordValue = z
  .string()
  .min(16)
  .max(127)
  .refine(
    (value) =>
      Buffer.byteLength(value) <= 127 &&
      Array.from(value).every(
        (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
      ),
    "Use 16–127 characters without control characters",
  );
export const nasPasswordSchema = z
  .object({ version: z.number().int().min(1), password: nasPasswordValue })
  .strict()
  .openapi("NasPassword");
export const nasStrengthInput = nasPasswordSchema.omit({ version: true });
export const nasStrengthSchema = z
  .object({ score: z.number().int(), entropy: z.number(), acceptable: z.boolean() })
  .openapi("NasPasswordStrength");

/** Unpadded base64url bytes of an exact or bounded length. */
const bytes = (min: number, max = min) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]*$/)
    .refine(
      (value) => {
        const length = Buffer.from(value, "base64url").length;
        return length >= min && length <= max;
      },
      `Use ${min === max ? min : `${min}–${max}`} base64url bytes`,
    );
/**
 * One wrapped copy of the vault's data key: AES-256-GCM under a key the browser derives from
 * the Passkey's PRF output for prfSalt. The server never sees the PRF output or the data key.
 */
const wrapFields = { prfSalt: bytes(32), wrappedKey: bytes(48), wrapIv: bytes(12) };
export const nasVaultSealedSchema = z
  .object({
    /** The password under the data key (AES-256-GCM, AAD bound to the user). */
    ciphertext: bytes(17, 143),
    iv: bytes(12),
    ...wrapFields,
  })
  .openapi("NasPasswordSealed");
/**
 * PUT /me/nas/password. `vault` (optional) is the encrypted copy with the Passkey assertion whose
 * PRF output sealed it. That one assertion is also the re-check (signing UX, 2026-12-03): a
 * session older than 5 minutes needs no separate 確認是你本人 before it.
 */
export const nasPasswordChangeSchema = z
  .object({
    version: z.number().int().min(1),
    password: nasPasswordValue,
    vault: passkeyResponseSchema.extend({ sealed: nasVaultSealedSchema }).optional(),
  })
  .strict()
  .openapi("NasPasswordChange");
export const nasVaultOptionsSchema = z
  .object({
    challengeId: z.uuid(),
    options: z.object({ challenge: z.string() }),
    /** PRF inputs of the Passkeys that hold a wrapped key, by WebAuthn credential ID. */
    salts: z.array(z.object({ credentialId: z.string(), prfSalt: z.string() })),
  })
  .openapi("NasVaultOptions");
