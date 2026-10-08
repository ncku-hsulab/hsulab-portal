import { z } from "@hono/zod-openapi";

export const providerSchema = z.enum(["github", "cloudflare"]);
export const snapshotSchema = z
  .object({
    members: z.array(
      z.object({
        id: z.string(),
        login: z.string(),
        profileUrl: z.url(),
        teams: z.array(z.string()),
      }),
    ),
    resources: z.array(
      z.object({
        id: z.string(),
        kind: z.enum(["zone", "tunnel", "worker"]),
        name: z.string(),
        status: z.string(),
      }),
    ),
    membership: z
      .object({
        invited: z.number().int(),
        addedTeams: z.number().int(),
        removed: z.number().int(),
        reviews: z.number().int(),
      })
      .optional(),
  })
  .openapi("InventorySnapshot");
export const jobSchema = z
  .object({
    id: z.uuid(),
    provider: providerSchema,
    target: z.string(),
    status: z.enum(["queued", "running", "succeeded", "failed"]),
    updatedAt: z.iso.datetime(),
    summary: z.string().nullable(),
    errorCode: z.string().nullable(),
  })
  .openapi("SyncJob");
export const overviewSchema = z
  .object({
    intervalMinutes: z.number().int(),
    sources: z.array(
      z.object({
        provider: providerSchema,
        target: z.string().nullable(),
        configured: z.boolean(),
        mode: z.enum(["inventory", "membership"]),
        observedAt: z.iso.datetime().nullable(),
        nextAttemptAt: z.iso.datetime().nullable(),
        snapshot: snapshotSchema.nullable(),
      }),
    ),
    jobs: z.array(jobSchema),
  })
  .openapi("SyncOverview");
export type Provider = z.infer<typeof providerSchema>;
export type InventorySnapshot = z.infer<typeof snapshotSchema>;
