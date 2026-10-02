/** Directory visibility only; protocol login checks its separate access roles. */
export const visibleTo = (roles: string[]) => ({
  enabled: true,
  listed: true,
  directoryRoles: { some: { role: { key: { in: roles } } } },
});
