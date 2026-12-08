import { z } from "@hono/zod-openapi";

const linkRoles = z
  .array(z.string().trim().min(1).max(64))
  .max(32)
  .refine((roles) => new Set(roles).size === roles.length)
  .describe("Who sees the link in 我的應用; empty means the same people who see the app.");

/** The 圖示庫 choice an icon was made from; null for an uploaded image. */
export const iconPresetSchema = z
  .object({
    icon: z.string().describe("Hugeicons export name."),
    color: z.string().describe("The tile's #RRGGBB background; the glyph colour derives from it."),
  })
  .nullable()
  .openapi("IconPreset");

export const applicationLinkSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    url: z.url(),
    roles: z.array(z.string()),
    iconId: z
      .uuid()
      .nullable()
      .describe("The link's icon (GET /api/v1/apps/{id}/links/{linkId}/icon)."),
    iconPreset: iconPresetSchema,
  })
  .openapi("ApplicationLink");

/** What a member sees: never the roles, and only links meant for them. */
export const directoryLinkSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    url: z.url(),
    iconId: z
      .uuid()
      .nullable()
      .describe("The link's icon (GET /api/v1/apps/{id}/links/{linkId}/icon)."),
  })
  .openapi("DirectoryLink");

export const applicationLinkInputSchema = z
  .object({
    label: z.string().trim().min(1).max(40),
    /** A full http(s) URL or a bare address such as 10.70.1.20:5000. */
    url: z.string().trim().min(1).max(2048),
    roles: linkRoles,
  })
  .strict()
  .openapi("ApplicationLinkInput");

export const updateApplicationLinkSchema = applicationLinkInputSchema
  .partial()
  .strict()
  .openapi("UpdateApplicationLink");

export const applicationLinkOrderSchema = z
  .object({ ids: z.array(z.uuid()).max(50) })
  .strict()
  .openapi("ApplicationLinkOrder");
