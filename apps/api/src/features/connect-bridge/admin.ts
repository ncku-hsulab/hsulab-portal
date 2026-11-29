import { hasAdminRole } from "../../lib/security.ts";

/**
 * Whether a person counts as an administrator to HsuLab Connect: the one rule behind both the
 * P6 JWT `admin` claim and P1's `users[].admin`, so the two never disagree. Takes role keys.
 */
export function connectAdmin(roleKeys: readonly string[]): boolean {
  return hasAdminRole({ roles: roleKeys });
}
