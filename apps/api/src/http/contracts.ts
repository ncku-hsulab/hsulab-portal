import { z } from "@hono/zod-openapi";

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
    roles: z.array(z.string()),
  })
  .openapi("User");
export const userPageSchema = z
  .object({ items: z.array(userSchema), nextCursor: z.uuid().nullable() })
  .openapi("UserPage");
export const passkeySchema = z
  .object({
    id: z.uuid(),
    deviceType: z.string(),
    backedUp: z.boolean(),
    createdAt: z.iso.datetime(),
    lastUsedAt: z.iso.datetime().nullable(),
  })
  .openapi("Passkey");
export const sessionSchema = z
  .object({
    id: z.uuid(),
    authMethod: z.enum(["EMAIL", "PASSKEY", "GITHUB", "DISCORD"]),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    current: z.boolean(),
  })
  .openapi("Session");
export const oauthProviderSchema = z
  .object({ provider: z.enum(["github", "discord"]), configured: z.boolean() })
  .openapi("OAuthProvider");
export const startOAuthSchema = z
  .object({
    purpose: z.enum(["login", "link"]),
    // Where a sign-in continues afterwards; the dashboard validates it again before use.
    returnTo: z.string().max(2048).optional(),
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
export const createUserSchema = z
  .object({
    username: z
      .string()
      .trim()
      .regex(/^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/),
    email: z.email().max(254),
    displayName: z.string().trim().min(1).max(120),
    roles: z
      .array(z.enum(["member", "admin"]))
      .min(1)
      .max(2)
      .refine((roles) => new Set(roles).size === roles.length),
  })
  .openapi("CreateUser");

export const updateUserSchema = z
  .object({
    status: z.enum(["ACTIVE", "DISABLED"]).optional(),
    roles: z
      .array(z.enum(["member", "admin"]))
      .min(1)
      .max(2)
      .refine((roles) => new Set(roles).size === roles.length)
      .optional(),
  })
  .refine((input) => input.status !== undefined || input.roles !== undefined)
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
    roles: z.array(z.enum(["member", "admin"])).min(1),
  })
  .openapi("CreateApplication");

export const adminAppSchema = appSchema
  .extend({ enabled: z.boolean(), listed: z.boolean(), oidcClientId: z.string().nullable() })
  .openapi("AdminApplication");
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
