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
    color: z
      .string()
      .nullable()
      .describe(
        "The tile's #RRGGBB background; the glyph colour derives from it. Null (links only): no background.",
      ),
    glyphColor: z
      .string()
      .nullable()
      .describe("Without a background: the glyph's #RRGGBB, or null for the chip's text colour."),
  })
  .nullable()
  .openapi("IconPreset");

const glyphTags = ["path", "circle", "rect", "ellipse", "line", "polyline", "polygon"] as const;
/**
 * A link icon without a background, drawn in place on the chip: SVG elements on a 24 × 24 grid
 * (only drawing tags and geometry/paint attributes; `currentColor` is the glyph colour).
 */
export const iconGlyphSchema = z
  .object({
    elements: z
      .array(
        z.object({
          tag: z.enum(glyphTags),
          attributes: z
            .record(z.string(), z.union([z.string(), z.number()]))
            .describe("SVG attributes in React/camelCase form (strokeWidth, fillRule, …)."),
        }),
      )
      .max(64),
    color: z
      .string()
      .nullable()
      .describe("The glyph's #RRGGBB, or null for the chip's text colour (light and dark)."),
  })
  .nullable()
  .openapi("IconGlyph");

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
    iconGlyph: iconGlyphSchema,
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
    iconGlyph: iconGlyphSchema.describe(
      "Set when the icon has no background: draw this glyph on the chip instead of the image.",
    ),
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
