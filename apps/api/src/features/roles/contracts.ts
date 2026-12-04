import { z } from "@hono/zod-openapi";

/** A role as 系統設定 › 角色 lists it. */
const roleSchema = z
  .object({
    id: z.uuid(),
    /** `member`, `admin`, `website:*`, or `team:<8 hex>` for a team role; never changes. */
    key: z.string(),
    name: z.string(),
    /** A team role (created here); false for the fixed system roles. */
    team: z.boolean(),
    members: z.number().int(),
    /** Apps it owns (負責人). */
    apps: z.number().int(),
  })
  .openapi("Role");

export const rolesSchema = z.object({ roles: z.array(roleSchema) }).openapi("Roles");

export const roleInputSchema = z
  .object({ name: z.string().trim().min(1).max(40) })
  .strict()
  .openapi("RoleInput");

export const roleMemberInputSchema = z
  .object({ userId: z.uuid() })
  .strict()
  .openapi("RoleMemberInput");

const named = z.object({ id: z.uuid(), name: z.string() });

export const roleDetailSchema = roleSchema
  .extend({
    people: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        username: z.string(),
        status: z.enum(["PENDING", "ACTIVE", "DISABLED"]),
      }),
    ),
    ownedApps: z.array(named),
  })
  .openapi("RoleDetail");

export const roleDeletionSchema = z
  .object({
    name: z.string(),
    /** People who lose the role. */
    members: z.number().int(),
    /** Apps it owns: they become administrator-managed. */
    ownedApps: z.array(named),
    /** Apps (and routes) whose sign-in rules name it: the role leaves the rule. */
    accessApps: z.array(named),
    /** Apps whose 應用目錄 visibility names it. */
    directoryApps: z.array(named),
    mailboxes: z.array(named),
    links: z.array(named),
  })
  .openapi("RoleDeletion");
