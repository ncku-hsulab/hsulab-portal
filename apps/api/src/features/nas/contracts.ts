import { z } from "@hono/zod-openapi";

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
    /** Which DSM group each NAS tier is placed in; Portal changes no other group. */
    groups: z.array(
      z.object({
        tier: z.enum(["MEMBER", "ADMIN"]),
        group: z.string(),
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
export const nasAssignmentSchema = z
  .object({
    version: z.number().int().min(0),
    tier: z.enum(["MEMBER", "ADMIN"]),
    enabled: z.boolean(),
  })
  .strict()
  .openapi("NasAssignment");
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
