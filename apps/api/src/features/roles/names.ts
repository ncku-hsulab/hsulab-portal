/** System roles keep an English label in the database; people see these names. */
const systemRoleNames: Record<string, string> = {
  member: "成員",
  admin: "管理員",
  "website:member": "網站成員",
  "website:editor": "網站編輯",
  "website:admin": "網站管理員",
};

/** A role as people see it: a team role by its own name, a system role by its readable one. */
export const roleName = (role: { key: string; label: string; team: boolean }) =>
  role.team ? role.label : (systemRoleNames[role.key] ?? role.label);
