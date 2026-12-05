import type {
  ExternalDecision,
  MemberDecision,
  PathAudience,
} from "../src/features/app-routes/member-access.ts";

/**
 * Who may sign in to a routed app. Every implementation of the member rule runs these: the pure
 * rule, the access state the API builds as the agent reads it, the directory, the access
 * preview (`member-access.test.ts`) and the database filter (`member-access.integration.ts`).
 */
export type MemberCase = {
  name: string;
  route: { membersEnabled: boolean; memberRolesOnly: boolean };
  appRoles: string[];
  user: {
    status: "ACTIVE" | "PENDING" | "DISABLED";
    mfaRecoveryRequired: boolean;
    roles: string[];
  };
  /** The path's audience; ANY when left out. */
  audience?: PathAudience;
  expected: MemberDecision;
};

const active = { status: "ACTIVE", mfaRecoveryRequired: false } as const;

export const memberCases: MemberCase[] = [
  {
    name: "any account",
    route: { membersEnabled: true, memberRolesOnly: false },
    appRoles: ["staff"],
    user: { ...active, roles: [] },
    expected: "any_member",
  },
  {
    name: "a role the app lists",
    route: { membersEnabled: true, memberRolesOnly: true },
    appRoles: ["staff", "student"],
    user: { ...active, roles: ["guest", "student"] },
    expected: "role_ok",
  },
  {
    name: "no role the app lists",
    route: { membersEnabled: true, memberRolesOnly: true },
    appRoles: ["staff"],
    user: { ...active, roles: ["student"] },
    expected: "role_missing",
  },
  {
    name: "roles only, and the app lists none",
    route: { membersEnabled: true, memberRolesOnly: true },
    appRoles: [],
    user: { ...active, roles: ["admin"] },
    expected: "role_missing",
  },
  {
    name: "members off, even with the role",
    route: { membersEnabled: false, memberRolesOnly: true },
    appRoles: ["staff"],
    user: { ...active, roles: ["staff"] },
    expected: "members_off",
  },
  {
    name: "members off, any account",
    route: { membersEnabled: false, memberRolesOnly: false },
    appRoles: [],
    user: { ...active, roles: [] },
    expected: "members_off",
  },
  {
    name: "a disabled account",
    route: { membersEnabled: true, memberRolesOnly: false },
    appRoles: [],
    user: { status: "DISABLED", mfaRecoveryRequired: false, roles: [] },
    expected: "account_inactive",
  },
  {
    name: "a pending account with the role",
    route: { membersEnabled: true, memberRolesOnly: true },
    appRoles: ["staff"],
    user: { status: "PENDING", mfaRecoveryRequired: false, roles: ["staff"] },
    expected: "account_inactive",
  },
  {
    name: "waiting on an MFA reset",
    route: { membersEnabled: true, memberRolesOnly: true },
    appRoles: ["staff"],
    user: { status: "ACTIVE", mfaRecoveryRequired: true, roles: ["staff"] },
    expected: "account_inactive",
  },
  {
    name: "a path for members",
    route: { membersEnabled: true, memberRolesOnly: true },
    appRoles: ["staff"],
    user: { ...active, roles: ["staff"] },
    audience: "MEMBERS",
    expected: "role_ok",
  },
  {
    name: "a path for external people only",
    route: { membersEnabled: true, memberRolesOnly: false },
    appRoles: [],
    user: { ...active, roles: [] },
    audience: "EXTERNALS",
    expected: "audience_externals_only",
  },
  {
    name: "rules that leave nobody",
    route: { membersEnabled: true, memberRolesOnly: false },
    appRoles: [],
    user: { ...active, roles: [] },
    audience: "NONE",
    expected: "audience_externals_only",
  },
];

/** External people with a current grant for the app: the route's switch and the path decide. */
export type ExternalCase = {
  name: string;
  externalsEnabled: boolean;
  audience: PathAudience;
  expected: ExternalDecision;
};

export const externalCases: ExternalCase[] = [
  {
    name: "open to external people",
    externalsEnabled: true,
    audience: "ANY",
    expected: "externals_open",
  },
  {
    name: "a path for external people",
    externalsEnabled: true,
    audience: "EXTERNALS",
    expected: "externals_open",
  },
  {
    name: "a path for members",
    externalsEnabled: true,
    audience: "MEMBERS",
    expected: "audience_members_only",
  },
  {
    name: "rules that leave nobody",
    externalsEnabled: true,
    audience: "NONE",
    expected: "audience_members_only",
  },
  {
    name: "external people off",
    externalsEnabled: false,
    audience: "ANY",
    expected: "externals_off",
  },
  {
    name: "off, even on their path",
    externalsEnabled: false,
    audience: "EXTERNALS",
    expected: "externals_off",
  },
];

export const admittedIn = (decision: MemberDecision) =>
  decision === "any_member" || decision === "role_ok";
