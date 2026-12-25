import { z } from "@hono/zod-openapi";
import { ssoSettingsSchema } from "../features/application-sso/contracts.ts";
import {
  applicationLinkSchema,
  directoryLinkSchema,
  iconPresetSchema,
} from "../features/application-links/contracts.ts";

const roleKeys = ["member", "admin", "website:member", "website:editor", "website:admin"] as const;
export const assignedRolesSchema = z
  .array(z.enum(roleKeys))
  .min(1)
  .max(roleKeys.length)
  .refine((roles) => new Set(roles).size === roles.length);

export const errorSchema = z.object({ error: z.string() }).openapi("ApiError");
export const okSchema = z.object({ ok: z.literal(true) }).openapi("Ok");
export const startEmailSchema = z
  .object({ identity: z.string().trim().min(2).max(254) })
  .openapi("StartEmail");
export const verifyEmailSchema = z
  .object({ identity: z.string().trim().min(2).max(254), code: z.string().regex(/^\d{8}$/) })
  .openapi("VerifyEmail");
export const userSchema = z
  .object({
    id: z.uuid(),
    username: z.string(),
    email: z.email(),
    displayName: z.string(),
    status: z.enum(["PENDING", "ACTIVE", "DISABLED"]),
    /** AUTOMATION: a test account that signs in only with its registered key. */
    kind: z.enum(["PERSON", "AUTOMATION"]).optional(),
    roles: z.array(z.string()),
    recoveryRequired: z.boolean().optional(),
    nasTier: z.enum(["MEMBER", "ADMIN"]).nullable().optional(),
    /** 「IT 通知」 (read-only to administrators; the person sets it in 個人設定 › 通知). */
    itNotifications: z.boolean().optional(),
  })
  .openapi("User");
/** The first factor passed; the authenticator or a recovery code comes next. */
export const mfaRequiredSchema = z.object({ mfa: z.literal("required") }).openapi("MfaRequired");
export const mfaVerifySchema = z
  .object({
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    recoveryCode: z.string().min(8).max(20).optional(),
  })
  .refine((value) => (value.code === undefined) !== (value.recoveryCode === undefined), {
    message: "Send either an authenticator code or a recovery code",
  })
  .openapi("MfaVerify");
export const mfaStatusSchema = z
  .object({
    /** The server has an encryption key, so authenticators can be set up. */
    available: z.boolean(),
    totpEnabled: z.boolean(),
    confirmedAt: z.iso.datetime().nullable(),
    recoveryCodesRemaining: z.number().int(),
  })
  .openapi("MfaStatus");
export const totpSetupSchema = z
  .object({ secret: z.string(), uri: z.string() })
  .openapi("TotpSetup");
export const totpCodeSchema = z.object({ code: z.string().regex(/^\d{6}$/) }).openapi("TotpCode");
export const recoveryCodesSchema = z
  .object({ codes: z.array(z.string()) })
  .openapi("RecoveryCodes");
export const resetMfaSchema = z
  .object({ reason: z.string().trim().min(2).max(200) })
  .openapi("ResetMfa");
export const userSecuritySchema = z
  .object({
    totpEnabled: z.boolean(),
    recoveryCodesRemaining: z.number().int(),
    passkeys: z.number().int(),
    identities: z.array(z.enum(["github", "discord"])),
    activeSessions: z.number().int(),
  })
  .openapi("UserSecurity");
export const userListItemSchema = userSchema
  .extend({
    passkeys: z.number().int().openapi({ description: "Registered passkeys" }),
    createdAt: z.iso.datetime(),
  })
  .openapi("UserListItem");
export const userPageSchema = z
  .object({
    items: z.array(userListItemSchema),
    nextCursor: z.uuid().nullable(),
    total: z.number().int().openapi({ description: "Accounts matching the filters, all pages" }),
  })
  .openapi("UserPage");
export const passkeyProviderSchema = z
  .object({
    name: z.string(),
    kind: z.enum(["platform", "password_manager", "browser"]),
  })
  .openapi("PasskeyProvider");
export const passkeySchema = z
  .object({
    id: z.uuid(),
    /** The owner's own name for it; null until named. */
    nickname: z.string().nullable(),
    /** Known storage provider from the reported AAGUID; null when it cannot be told. */
    provider: passkeyProviderSchema.nullable(),
    deviceType: z.string(),
    backedUp: z.boolean(),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
    /** The WebAuthn credential ID, base64url (public; for signing-chain enrolment). */
    credentialId: z.string(),
    /** The COSE public key exactly as stored, base64url; its SHA-256 is the chain key ID. */
    publicKey: z.string(),
    /** It can sign for HsuLab Connect (ES256 or EdDSA); other algorithms only sign in. */
    canSign: z.boolean(),
  })
  .openapi("Passkey");
/** Trimmed, 1–40 characters, no control characters; null clears the name. */
export const renamePasskeySchema = z
  .object({
    nickname: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .refine((value) => !/\p{Cc}/u.test(value), "control characters are not allowed")
      .nullable(),
  })
  .openapi("RenamePasskey");
export const passkeyChainLinkSchema = z
  .strictObject({
    /** The canonical device link Connect drafted, base64url. */
    payload: z.string().max(4096),
  })
  .openapi("PasskeyChainLink");
export const passkeyChainLinkResultSchema = z
  .object({
    /** Goes into the link envelope's `signatures` as it is. */
    signature: z.object({ type: z.literal("portal"), keyId: z.string(), signature: z.string() }),
  })
  .openapi("PasskeyChainLinkResult");
export const sessionSchema = z
  .object({
    id: z.uuid(),
    authMethod: z.enum(["EMAIL", "PASSKEY", "GITHUB", "DISCORD", "AUTOMATION_KEY", "DEVICE"]),
    device: z.string(),
    /** For a DEVICE sign-in: the device that approved it. */
    approvedBy: z.string().nullable().optional(),
    ipAddress: z.string().nullable(),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    current: z.boolean(),
    /** A browser sign-in, or the hsulab CLI's (listed under 命令列). */
    kind: z.enum(["browser", "cli"]),
    /**
     * 接收登入請求: whether 用其他裝置核准登入 may ask this device. Null for a sign-in that can
     * never approve (a recovery-only, automation key or CLI sign-in).
     */
    acceptsSignInRequests: z.boolean().nullable(),
  })
  .openapi("Session");
export const oauthProviderSchema = z
  .object({ provider: z.enum(["github", "discord"]), configured: z.boolean() })
  .openapi("OAuthProvider");
export const startOAuthSchema = z
  .object({
    // reauth: verify the signed-in session again with a linked account that has two-factor on.
    purpose: z.enum(["login", "link", "reauth"]),
    // Where a sign-in continues afterwards; the dashboard validates it again before use. For reauth,
    // the dashboard path to return to.
    returnTo: z.string().max(2048).optional(),
    // Set when the round trip runs in a popup: the landing page hands its result, with this
    // value, back to the window that opened it.
    popup: z
      .string()
      .regex(/^[A-Za-z0-9_-]{22,64}$/)
      .optional(),
  })
  .openapi("StartOAuth");
export const oauthRedirectSchema = z.object({ url: z.url() }).openapi("OAuthRedirect");
export const identitySchema = z
  .object({
    provider: z.enum(["github", "discord"]),
    username: z.string(),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
  })
  .openapi("LinkedIdentity");
export const appSchema = z
  .object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    description: z.string(),
    category: z.string(),
    type: z.enum(["BOOKMARK", "OIDC", "SAML", "FORWARD_AUTH"]),
    url: z.url(),
  })
  .openapi("Application");
/** Where a list shows an app: see `appSection` (features/directory/sections.ts). */
export const appSectionSchema = z.enum(["category", "member", "uncategorized"]).openapi({
  description:
    "category: under its category; member: no category, owned by a person or a team role (成員的應用); uncategorized: no category, owned by the admin role (未分類). Lists show categories, then 成員的應用, then 未分類.",
});
const listOwnerSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("person"), id: z.uuid(), name: z.string() }),
    z
      .object({ kind: z.literal("role"), id: z.uuid(), key: z.string(), name: z.string() })
      .describe(
        "Everyone holding this role manages the app; the `admin` role (named 管理員) is the lab's.",
      ),
  ])
  .describe("Who owns the app: one person or one role, always one of the two.")
  .openapi("AppOwner");
export const maintenanceSchema = z
  .object({
    reason: z.string().trim().min(1).max(500),
    alternativeUrl: z.url().max(2048).nullable(),
  })
  .strict()
  .openapi("ApplicationMaintenance");
export const directoryAppSchema = appSchema
  .extend({
    favorite: z.boolean(),
    lastOpenedAt: z.iso.datetime().nullable(),
    maintenance: maintenanceSchema.nullable(),
    iconId: z.uuid().nullable(),
    /** Extra addresses this person may see, in order; the main URL stays `url`. */
    links: z.array(directoryLinkSchema),
    section: appSectionSchema,
    owner: listOwnerSchema,
    sortOrder: z.number().int().describe("Order within its section (then by name)."),
  })
  .openapi("DirectoryApplication");
export const favoriteAppSchema = z
  .object({ favorite: z.boolean() })
  .strict()
  .openapi("FavoriteApplication");
export const createUserSchema = z
  .object({
    username: z
      .string()
      .trim()
      .regex(/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/),
    email: z.email().max(254),
    displayName: z.string().trim().min(1).max(120),
    roles: assignedRolesSchema,
    nasTier: z.enum(["MEMBER", "ADMIN"]).nullable().default(null),
  })
  .openapi("CreateUser");

export const updateUserSchema = z
  .object({
    status: z.enum(["PENDING", "ACTIVE", "DISABLED"]).optional(),
    roles: assignedRolesSchema.optional(),
    expectedRoles: z
      .array(z.string().min(1))
      .refine((roles) => new Set(roles).size === roles.length)
      .optional(),
    nasTier: z.enum(["MEMBER", "ADMIN"]).nullable().optional(),
    expectedNasTier: z.enum(["MEMBER", "ADMIN"]).nullable().optional(),
    /** Accepted and ignored: an automation test account is never an administrator (refused with 409). */
    confirmAdmin: z.literal(true).optional(),
  })
  .refine(
    (input) =>
      input.status !== undefined || input.roles !== undefined || input.nasTier !== undefined,
  )
  .refine((input) => input.roles === undefined || input.expectedRoles !== undefined, {
    path: ["expectedRoles"],
    message: "expectedRoles is required when changing roles",
  })
  .openapi("UpdateUser");

export const createAppSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9-]{2,63}$/),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).default(""),
    category: z.string().trim().min(1).max(80),
    type: z.enum(["BOOKMARK", "OIDC", "SAML", "FORWARD_AUTH"]),
    url: z.url(),
    oidcClientId: z.string().min(1).max(120).optional(),
    protocolSettings: ssoSettingsSchema.optional(),
    roles: assignedRolesSchema.describe(
      "SSO access roles; bookmarks do not protect their destination.",
    ),
    directoryRoles: assignedRolesSchema
      .optional()
      .describe("Directory visibility only. Defaults to roles on creation for existing callers."),
  })
  .openapi("CreateApplication");

export const adminAppSchema = appSchema
  .extend({
    managedBy: z
      .enum(["nas", "app-route"])
      .nullable()
      .describe("Owned by the NAS settings or an app route; edit it there."),
    enabled: z.boolean(),
    listed: z.boolean(),
    requiresNasAccount: z
      .boolean()
      .describe(
        "Sign-in also needs an active NAS account; the NAS username is preferred_username.",
      ),
    oidcClientId: z.string().nullable(),
    roles: z.array(z.string()).describe("SSO access roles."),
    directoryRoles: z
      .array(z.string())
      .describe("Directory visibility roles; do not grant SSO access."),
    sortOrder: z.number().int(),
    iconId: z.uuid().nullable(),
    iconPreset: iconPresetSchema,
    owner: listOwnerSchema,
    mine: z
      .boolean()
      .describe(
        "我的應用: the signed-in person owns it, themselves or through a role they hold (administrators manage others without owning them).",
      ),
    section: appSectionSchema,
    maintenance: maintenanceSchema.nullable(),
    links: z.array(applicationLinkSchema),
    ssoApplicationId: z
      .uuid()
      .nullable()
      .describe("A route's app: the OIDC/SAML app linked to the route (one catalog entry)."),
    routeApplicationId: z
      .uuid()
      .nullable()
      .describe("A linked OIDC/SAML app: the route's app it belongs to; never listed on its own."),
    linkable: z
      .boolean()
      .describe("An OIDC/SAML app that may be attached to a route (not reserved or linked)."),
    updatedAt: z.iso.datetime(),
  })
  .openapi("AdminApplication");
export const appCategoriesSchema = z
  .object({ categories: z.array(z.string()) })
  .openapi("ApplicationCategories");
export const ownerCandidatesSchema = z
  .object({
    people: z.array(z.object({ id: z.uuid(), name: z.string(), username: z.string() })),
    /** Roles that may own it: the admin role first and every team role for administrators, the team roles held for others. */
    roles: z.array(
      z.object({ id: z.uuid(), key: z.string(), name: z.string(), members: z.number().int() }),
    ),
  })
  .openapi("AppOwnerCandidates");
/** Where an app goes in its 應用目錄 section: first (null), or right after another app. */
export const appPositionSchema = z
  .object({
    after: z.uuid().nullable().describe("The app it follows in its section; null puts it first."),
  })
  .strict()
  .openapi("AppPosition");

/** Editable after creation; slug, type and OIDC client stay fixed (enabling checks them). */
export const updateAppSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    category: z.string().trim().min(1).max(80).optional(),
    url: z.url().optional(),
    roles: assignedRolesSchema.optional(),
    directoryRoles: assignedRolesSchema.optional(),
    listed: z.boolean().optional(),
    requiresNasAccount: z
      .boolean()
      .optional()
      .describe("Administrators only, OIDC apps other than the NAS app."),
    sortOrder: z.number().int().min(0).max(9999).optional(),
    maintenance: maintenanceSchema
      .nullable()
      .optional()
      .describe(
        "Maintenance notice only; null clears it. Does not change SSO access or enabled status.",
      ),
    owner: z
      .union([z.object({ personId: z.uuid() }).strict(), z.object({ roleId: z.uuid() }).strict()])
      .optional()
      .describe(
        "A person or a role; an app always has one. Administrators may choose anyone, any team role or the admin role (the lab's); an owner may choose an active member or a team role they hold. A route's sign-in app and the route change owner together.",
      ),
  })
  .openapi("UpdateApplication");
export const auditSchema = z
  .object({
    id: z.uuid(),
    actorId: z.uuid().nullable(),
    actorName: z.string().nullable(),
    action: z.string(),
    targetType: z.string(),
    targetId: z.string().nullable(),
    outcome: z.string(),
    createdAt: z.iso.datetime(),
  })
  .openapi("AuditEvent");

/** How the signed-in person can prove it is still them, and until when they already have. */
export const reauthStatusSchema = z
  .object({
    /** End of the current recent-verification window; null when it has passed. */
    recentUntil: z.iso.datetime().nullable(),
    passkey: z.boolean(),
    /** The account's own address that receives the code. */
    email: z.string(),
    /** An authenticator is enrolled, so its code or a recovery code also re-verifies. */
    mfa: z.boolean(),
    /** This session was verified by a strong factor (Passkey, authenticator, OAuth with two-factor). */
    strong: z.boolean(),
    /**
     * Linked GitHub/Discord accounts that had two-factor on at their last use: signing in with one
     * again (purpose `reauth`) is a strong verification.
     */
    oauth: z.array(z.enum(["github", "discord"])),
  })
  .openapi("ReauthStatus");
export const reauthResultSchema = z
  .object({
    userId: z.uuid(),
    recentUntil: z.iso.datetime(),
    /** Only with a `sessionKey`: whether this browser's signing key was re-bound (false: skipped). */
    sessionKeyBound: z.boolean().optional(),
  })
  .openapi("ReauthResult");
export const reauthEmailSchema = z
  .object({ code: z.string().regex(/^\d{8}$/) })
  .openapi("ReauthEmail");
/** Exactly one of the authenticator's current code or an unused recovery code. */
export const reauthMfaSchema = z
  .object({
    totpCode: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    recoveryCode: z.string().min(8).max(20).optional(),
  })
  .refine((value) => (value.totpCode === undefined) !== (value.recoveryCode === undefined), {
    message: "Send exactly one of totpCode or recoveryCode",
  })
  .openapi("ReauthMfa");
