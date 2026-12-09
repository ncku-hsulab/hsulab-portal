/**
 * The hash of the genesis version of the signed administrator roster (hsulab.admin-roster/1) Connect
 * signed (base64url SHA-256 of its payload). Empty until the release that names it: until then the
 * roster rows are stored and shown, and the `admin` role decides who is an administrator
 * (lib/admin-roster.ts). Set it only after that genesis is stored and verified in production.
 */
export const ADMIN_ROSTER_GENESIS = "";
