import { assignedRoles, type AssignedRole } from "@/api/contract";
import type { Role } from "@ncku-hsulab/ui/settings-page";

/** Readable names for the roles Portal assigns. */
export const roleLabel: Record<AssignedRole, string> = {
  member: "成員",
  admin: "管理員",
  "website:member": "網站成員",
  "website:editor": "網站編輯",
  "website:admin": "網站管理員",
};
export const roleChoices: Role[] = assignedRoles.map((key) => ({ key, label: roleLabel[key] }));
export const roleText = (keys: string[]) =>
  keys.length ? keys.map((key) => roleLabel[key as AssignedRole] ?? key).join("、") : "未選擇";
