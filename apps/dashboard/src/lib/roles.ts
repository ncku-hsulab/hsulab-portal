import { ApiError } from "@/api/client";
import { assignedRoles, type AssignedRole } from "@/api/contract";
import { errorMessage } from "@/lib/errors";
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

/**
 * The words for a role change the API refuses. An automation test account cannot be an
 * administrator (`automation_admin_not_allowed`, 409); any other refusal keeps its own sentence.
 */
export function roleChangeMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError && failure.code === "automation_admin_not_allowed")
    return "自動化測試帳號不能成為管理員。要給管理權限，請改用一般成員帳號。";
  if (failure instanceof ApiError && failure.code === "admin_roster_required")
    return "管理員由「管理員」頁面指定，請到那裡變更。";
  return errorMessage(failure, fallback);
}
