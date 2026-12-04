/** Where new apps land unless another category is chosen; matches the admin category list. */
const UNCATEGORIZED = "未分類";

/**
 * Where an app is listed (應用, the directory, the status page), one rule everywhere:
 * - `category`: it has a public category (anything but 未分類);
 * - `member`: no category, and its owner is a member rather than an administrator, or a team
 *   role (shown together as 成員的應用, each with its owner);
 * - `uncategorized`: no category and run by administrators (未分類).
 * The lists show the categories first, then 成員的應用, then 未分類.
 */
export type AppSection = "category" | "member" | "uncategorized";

type OwnerRoles = { roles: { role: { key: string } }[] } | null | undefined;

export function appSection(app: {
  category: string | null;
  owner?: OwnerRoles;
  ownerRole?: { key: string } | null | undefined;
}): AppSection {
  const category = app.category?.trim() ?? "";
  if (category && category !== UNCATEGORIZED) return "category";
  if (app.ownerRole && app.ownerRole.key !== "admin") return "member";
  const owner = app.owner;
  if (owner && !owner.roles.some(({ role }) => role.key === "admin")) return "member";
  return "uncategorized";
}

/** The owning role's fields every list needs (beside `ownerWithRoles`). */
export const ownerRoleView = { select: { id: true, key: true, label: true } } as const;

export type ListOwner =
  | { kind: "person"; id: string; name: string }
  | { kind: "role"; id: string; key: string; name: string }
  | null;

/** Who manages the app besides administrators, as the lists show it. */
export function listOwner(app: {
  owner?: { id: string; displayName: string } | null;
  ownerRole?: { id: string; key: string; label: string } | null;
}): ListOwner {
  if (app.owner) return { kind: "person", id: app.owner.id, name: app.owner.displayName };
  if (app.ownerRole)
    return {
      kind: "role",
      id: app.ownerRole.id,
      key: app.ownerRole.key,
      name: app.ownerRole.label,
    };
  return null;
}

/** The owner fields every list needs: who it is, and their roles for `appSection`. */
export const ownerWithRoles = {
  select: {
    id: true,
    displayName: true,
    roles: { select: { role: { select: { key: true } } } },
  },
} as const;
