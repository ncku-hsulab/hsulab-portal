import { z } from "@hono/zod-openapi";

const linkRoles = z
  .array(z.string().trim().min(1).max(64))
  .max(32)
  .refine((roles) => new Set(roles).size === roles.length)
  .describe("Who sees the link in 我的應用; empty means the same people who see the app.");

export const applicationLinkSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    url: z.url(),
    roles: z.array(z.string()),
  })
  .openapi("ApplicationLink");

/** What a member sees: never the roles, and only links meant for them. */
export const directoryLinkSchema = z
  .object({ id: z.uuid(), label: z.string(), url: z.url() })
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
