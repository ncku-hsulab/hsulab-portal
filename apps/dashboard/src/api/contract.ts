// Generated OpenAPI types define the contract; these parsers validate untrusted JSON at runtime.
import { UserFacingError } from "@/lib/errors";
import type { components } from "./schema.gen";

export type Me = components["schemas"]["User"];
export type Passkey = components["schemas"]["Passkey"];
export type ReauthStatus = components["schemas"]["ReauthStatus"];
export type ReauthResult = components["schemas"]["ReauthResult"];
export type AccountSession = components["schemas"]["Session"];
export type Application = components["schemas"]["Application"];
export type DirectoryApp = components["schemas"]["DirectoryApplication"];
export type AdminApp = components["schemas"]["AdminApplication"];
export type AdminUser = components["schemas"]["User"];
export type UserPage = components["schemas"]["UserPage"];
export type UserListItem = components["schemas"]["UserListItem"];
export type AutomationKey = components["schemas"]["AutomationKey"];
export type AutomationAccount = components["schemas"]["AutomationAccount"];
/** A test account that signs in only with its registered key (no Email, no Passkey). */
export const isAutomation = (user: Pick<AdminUser, "kind">) => user.kind === "AUTOMATION";
export type AuditEvent = components["schemas"]["AuditEvent"];
export type OAuthProvider = components["schemas"]["OAuthProvider"];
export type LinkedIdentity = components["schemas"]["LinkedIdentity"];
export type ProviderKey = OAuthProvider["provider"];
export type MfaStatus = components["schemas"]["MfaStatus"];
export type TotpSetup = components["schemas"]["TotpSetup"];
export type UserSecurity = components["schemas"]["UserSecurity"];
export type AssignedRole = components["schemas"]["CreateUser"]["roles"][number];
export const assignedRoles = [
  "member",
  "admin",
  "website:member",
  "website:editor",
  "website:admin",
] as const satisfies readonly AssignedRole[];
export function isAssignedRole(role: string): role is AssignedRole {
  return assignedRoles.some((value) => value === role);
}
const providerKeys = ["github", "discord"] as const satisfies readonly ProviderKey[];

export type SyncJob = components["schemas"]["SyncJob"];
export type SyncOverview = components["schemas"]["SyncOverview"];

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  }
  return value as Record<string, unknown>;
}

export function text(value: unknown): string {
  if (typeof value !== "string") throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  return value;
}

export function choice<T extends string>(value: unknown, options: readonly T[]): T {
  if (typeof value !== "string" || !options.some((option) => option === value)) {
    throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  }
  return value as T;
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  return value.map(text);
}

export function items<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  return value.map(parse);
}

export function parseMe(value: unknown): Me {
  const data = record(value);
  return {
    id: text(data.id),
    username: text(data.username),
    displayName: text(data.displayName),
    email: text(data.email),
    status: choice(data.status, ["PENDING", "ACTIVE", "DISABLED"]),
    roles: strings(data.roles),
    recoveryRequired: data.recoveryRequired === undefined ? false : flag(data.recoveryRequired),
  };
}

export function parsePasskey(value: unknown): Passkey {
  const data = record(value);
  if (typeof data.backedUp !== "boolean") {
    throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  }
  const provider = data.provider === null ? null : record(data.provider);
  return {
    id: text(data.id),
    nickname: data.nickname === null ? null : text(data.nickname),
    provider: provider && {
      name: text(provider.name),
      kind: choice(provider.kind, ["platform", "password_manager", "browser"]),
    },
    deviceType: text(data.deviceType),
    backedUp: data.backedUp,
    createdAt: text(data.createdAt),
    lastUsedAt: data.lastUsedAt === null ? null : text(data.lastUsedAt),
    credentialId: text(data.credentialId),
    publicKey: text(data.publicKey),
    canSign: data.canSign === true,
  };
}

export function parsePasskeys(value: unknown): Passkey[] {
  return items(value, parsePasskey);
}

export function parseReauthStatus(value: unknown): ReauthStatus {
  const data = record(value);
  if (typeof data.passkey !== "boolean" || typeof data.mfa !== "boolean")
    throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  return {
    recentUntil: data.recentUntil === null ? null : text(data.recentUntil),
    passkey: data.passkey,
    email: text(data.email),
    mfa: data.mfa,
  };
}

export function parseReauthResult(value: unknown): ReauthResult {
  const data = record(value);
  return {
    userId: text(data.userId),
    recentUntil: text(data.recentUntil),
    ...(typeof data.sessionKeyBound === "boolean" && { sessionKeyBound: data.sessionKeyBound }),
  };
}

/** The app a sign-in continues to, as the API names it; `name` is null when it cannot. */
export type SignInDestination = { name: string | null; icon: boolean };

export function parseSignInDestination(value: unknown): SignInDestination {
  const data = record(value);
  if (typeof data.icon !== "boolean")
    throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  return { name: data.name === null ? null : text(data.name), icon: data.icon };
}

export function parseOAuthProviders(value: unknown): OAuthProvider[] {
  return items(value, (item) => {
    const data = record(item);
    if (typeof data.configured !== "boolean")
      throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
    return { provider: choice(data.provider, providerKeys), configured: data.configured };
  });
}

export function parseIdentities(value: unknown): LinkedIdentity[] {
  return items(value, (item) => {
    const data = record(item);
    return {
      provider: choice(data.provider, providerKeys),
      username: text(data.username),
      createdAt: text(data.createdAt),
      lastUsedAt: data.lastUsedAt === null ? null : text(data.lastUsedAt),
    };
  });
}

/** A provider authorization URL; only the two known provider hosts are accepted. */
export function parseOAuthRedirect(value: unknown): string {
  const url = new URL(text(record(value).url));
  if (url.protocol !== "https:" || !["github.com", "discord.com"].includes(url.hostname))
    throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  return url.href;
}

const bad = () => new UserFacingError("API 回應格式不符。請確認前後端契約。");
export const integer = (value: unknown) => {
  if (typeof value !== "number" || !Number.isInteger(value)) throw bad();
  return value;
};
export const flag = (value: unknown) => {
  if (typeof value !== "boolean") throw bad();
  return value;
};

export function parseMfaStatus(value: unknown): MfaStatus {
  const data = record(value);
  return {
    available: flag(data.available),
    totpEnabled: flag(data.totpEnabled),
    confirmedAt: data.confirmedAt === null ? null : text(data.confirmedAt),
    recoveryCodesRemaining: integer(data.recoveryCodesRemaining),
  };
}

export function parseTotpSetup(value: unknown): TotpSetup {
  const data = record(value);
  const uri = text(data.uri);
  if (!uri.startsWith("otpauth://totp/")) throw bad();
  return { secret: text(data.secret), uri };
}

export function parseRecoveryCodes(value: unknown): string[] {
  return strings(record(value).codes);
}

export function parseUserSecurity(value: unknown): UserSecurity {
  const data = record(value);
  return {
    totpEnabled: flag(data.totpEnabled),
    recoveryCodesRemaining: integer(data.recoveryCodesRemaining),
    passkeys: integer(data.passkeys),
    identities: strings(data.identities).map((item) => choice(item, providerKeys)),
    activeSessions: integer(data.activeSessions),
  };
}

export function parseSessions(value: unknown): AccountSession[] {
  return items(value, (item) => {
    const data = record(item);
    if (typeof data.current !== "boolean") {
      throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
    }
    return {
      id: text(data.id),
      authMethod: choice(data.authMethod, ["EMAIL", "PASSKEY", "GITHUB", "DISCORD"]),
      device: text(data.device),
      ipAddress: data.ipAddress === null ? null : text(data.ipAddress),
      createdAt: text(data.createdAt),
      expiresAt: text(data.expiresAt),
      current: data.current,
    };
  });
}

function appUrl(value: unknown): string {
  const url = text(value);
  try {
    if (!["http:", "https:"].includes(new URL(url).protocol)) throw new TypeError("unsafe");
  } catch {
    throw new UserFacingError("應用網址不安全或格式不符。");
  }
  return url;
}

function parseMaintenance(value: unknown): DirectoryApp["maintenance"] {
  if (value === null) return null;
  const data = record(value);
  const reason = text(data.reason);
  if (!reason.trim() || reason.length > 500) throw bad();
  return {
    reason,
    alternativeUrl: data.alternativeUrl === null ? null : appUrl(data.alternativeUrl),
  };
}

function iconId(value: unknown): string | null {
  if (value === null) return null;
  const id = text(value);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw bad();
  return id;
}

/** Extra addresses of an app; an older API without them means none. */
function parseLinks(value: unknown): DirectoryApp["links"] {
  if (value === undefined) return [];
  return items(value, (item) => {
    const data = record(item);
    const label = text(data.label);
    if (!label.trim() || label.length > 40) throw bad();
    return { id: text(data.id), label, url: appUrl(data.url) };
  });
}

function parseAdminLinks(value: unknown): AdminApp["links"] {
  if (value === undefined) return [];
  const links = parseLinks(value);
  return links.map((link, index) => ({
    ...link,
    roles: strings(record((value as unknown[])[index]).roles),
  }));
}

export function parseApps(value: unknown): Application[] {
  return items(value, (item) => {
    const data = record(item);
    return {
      id: text(data.id),
      slug: text(data.slug),
      name: text(data.name),
      description: text(data.description),
      category: text(data.category),
      url: appUrl(data.url),
      type: choice(data.type, ["BOOKMARK", "OIDC", "SAML", "FORWARD_AUTH"]),
    };
  });
}

export function parseDirectoryApps(value: unknown): DirectoryApp[] {
  return parseApps(value).map((app, index) => {
    const data = record((value as unknown[])[index]);
    const lastOpenedAt = data.lastOpenedAt === null ? null : text(data.lastOpenedAt);
    if (lastOpenedAt !== null && !Number.isFinite(Date.parse(lastOpenedAt))) throw bad();
    return {
      ...app,
      favorite: flag(data.favorite),
      lastOpenedAt,
      maintenance: parseMaintenance(data.maintenance),
      iconId: iconId(data.iconId),
      links: parseLinks(data.links),
      section: parseSection(data.section),
      owner: data.owner === null || data.owner === undefined ? null : parseOwner(data.owner),
      sortOrder: typeof data.sortOrder === "number" ? data.sortOrder : 0,
    };
  });
}

export function parseAdminApps(value: unknown): AdminApp[] {
  const apps = parseApps(value);
  return apps.map((app, index) => {
    const data = record((value as unknown[])[index]);
    if (typeof data.enabled !== "boolean" || typeof data.listed !== "boolean") {
      throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
    }
    if (data.oidcClientId !== null && typeof data.oidcClientId !== "string") {
      throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
    }
    if (typeof data.sortOrder !== "number") {
      throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
    }
    return {
      ...app,
      managedBy:
        data.managedBy === null || data.managedBy === undefined
          ? null
          : choice(data.managedBy, ["nas", "app-route"] as const),
      enabled: data.enabled,
      listed: data.listed,
      oidcClientId: data.oidcClientId,
      roles: strings(data.roles),
      directoryRoles: strings(data.directoryRoles),
      sortOrder: data.sortOrder,
      iconId: iconId(data.iconId),
      owner: data.owner === null ? null : parseOwner(data.owner),
      section: parseSection(data.section),
      maintenance: parseMaintenance(data.maintenance),
      links: parseAdminLinks(data.links),
      ssoApplicationId: optionalId(data.ssoApplicationId),
      routeApplicationId: optionalId(data.routeApplicationId),
      linkable: data.linkable === true,
      updatedAt: text(data.updatedAt),
    };
  });
}

/** Where a list shows an app (categories, then 成員的應用, then 未分類). */
export type AppSection = "category" | "member" | "uncategorized";
export function parseSection(value: unknown): AppSection {
  return choice(value, ["category", "member", "uncategorized"] as const);
}

/** A linked app's ID; an older API without the field means none. */
function optionalId(value: unknown): string | null {
  return value === undefined ? null : iconId(value);
}

export type AppOwner = NonNullable<AdminApp["owner"]>;

/** A person, or a team role whose holders all manage the app. */
function parseOwner(value: unknown): AppOwner {
  const owner = record(value);
  return owner.kind === "role"
    ? { kind: "role", id: text(owner.id), key: text(owner.key), name: text(owner.name) }
    : { kind: "person", id: text(owner.id), name: text(owner.name) };
}

export function parseUsers(value: unknown): AdminUser[] {
  return items(value, (item) => {
    const data = record(item);
    return {
      id: text(data.id),
      username: text(data.username),
      displayName: text(data.displayName),
      email: text(data.email),
      roles: strings(data.roles),
      status: choice(data.status, ["PENDING", "ACTIVE", "DISABLED"]),
      ...(data.kind === undefined
        ? {}
        : { kind: choice(data.kind, ["PERSON", "AUTOMATION"] as const) }),
      ...(data.nasTier === undefined
        ? {}
        : {
            nasTier:
              data.nasTier === null ? null : choice(data.nasTier, ["MEMBER", "ADMIN"] as const),
          }),
    };
  });
}

export function parseUserPage(value: unknown): UserPage {
  const data = record(value);
  const rows = items(data.items, record);
  return {
    items: parseUsers(rows).map((user, index) => ({
      ...user,
      passkeys: integer(rows[index]!.passkeys),
      createdAt: text(rows[index]!.createdAt),
    })),
    nextCursor: data.nextCursor === null ? null : text(data.nextCursor),
    total: integer(data.total),
  };
}

export function parseAudit(value: unknown): AuditEvent[] {
  return items(value, (item) => {
    const data = record(item);
    return {
      id: text(data.id),
      actorId: data.actorId === null ? null : text(data.actorId),
      actorName: data.actorName === null ? null : text(data.actorName),
      action: text(data.action),
      targetType: text(data.targetType),
      targetId: data.targetId === null ? null : text(data.targetId),
      outcome: text(data.outcome),
      createdAt: text(data.createdAt),
    };
  });
}

export function parseSyncJobs(value: unknown): SyncJob[] {
  return items(value, (item) => {
    const data = record(item);
    return {
      id: text(data.id),
      target: text(data.target),
      provider: choice(data.provider, ["github", "cloudflare"]),
      status: choice(data.status, ["queued", "running", "succeeded", "failed"]),
      updatedAt: text(data.updatedAt),
      summary: data.summary === null ? null : text(data.summary),
      errorCode: data.errorCode === null ? null : text(data.errorCode),
    };
  });
}

export function parseSyncOverview(value: unknown): SyncOverview {
  const data = record(value);
  if (typeof data.intervalMinutes !== "number") throw new UserFacingError("同步設定無法讀取。");
  return {
    intervalMinutes: data.intervalMinutes,
    jobs: parseSyncJobs(data.jobs),
    sources: items(data.sources, (item) => {
      const source = record(item);
      const snapshot = source.snapshot === null ? null : record(source.snapshot);
      return {
        provider: choice(source.provider, ["github", "cloudflare"]),
        target: source.target === null ? null : text(source.target),
        configured: flag(source.configured),
        mode: choice(source.mode, ["inventory", "membership"]),
        observedAt: source.observedAt === null ? null : text(source.observedAt),
        nextAttemptAt: source.nextAttemptAt === null ? null : text(source.nextAttemptAt),
        snapshot: snapshot
          ? {
              ...(snapshot.membership === undefined
                ? {}
                : (() => {
                    const result = record(snapshot.membership);
                    return {
                      membership: {
                        invited: integer(result.invited),
                        addedTeams: integer(result.addedTeams),
                        removed: integer(result.removed),
                        reviews: integer(result.reviews),
                      },
                    };
                  })()),
              members: items(snapshot.members, (row) => {
                const member = record(row);
                return {
                  id: text(member.id),
                  login: text(member.login),
                  profileUrl: text(member.profileUrl),
                  teams: strings(member.teams),
                };
              }),
              resources: items(snapshot.resources, (row) => {
                const resource = record(row);
                return {
                  id: text(resource.id),
                  name: text(resource.name),
                  kind: choice(resource.kind, ["zone", "tunnel", "worker"]),
                  status: text(resource.status),
                };
              }),
            }
          : null,
      };
    }),
  };
}
