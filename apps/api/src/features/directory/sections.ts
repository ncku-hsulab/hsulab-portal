/** Where new apps land unless another category is chosen; matches the admin category list. */
const UNCATEGORIZED = "未分類";

/**
 * Where an app is listed (應用, the directory, the status page), one rule everywhere:
 * - `category`: it has a public category (anything but 未分類);
 * - `member`: no category, and its owner is a member rather than an administrator
 *   (shown together as 成員的應用, each with its owner);
 * - `uncategorized`: no category and run by administrators (未分類).
 * The lists show the categories first, then 成員的應用, then 未分類.
 */
export type AppSection = "category" | "member" | "uncategorized";

type OwnerRoles = { roles: { role: { key: string } }[] } | null | undefined;

export function appSection(app: { category: string | null; owner?: OwnerRoles }): AppSection {
  const category = app.category?.trim() ?? "";
  if (category && category !== UNCATEGORIZED) return "category";
  const owner = app.owner;
  if (owner && !owner.roles.some(({ role }) => role.key === "admin")) return "member";
  return "uncategorized";
}

/** The owner fields every list needs: who it is, and their roles for `appSection`. */
export const ownerWithRoles = {
  select: {
    id: true,
    displayName: true,
    roles: { select: { role: { select: { key: true } } } },
  },
} as const;
