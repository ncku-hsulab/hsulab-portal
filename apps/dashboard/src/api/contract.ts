// Generated OpenAPI types define the contract; the generated Zod schemas check untrusted JSON
// against it at runtime. A few parsers here add what the browser must not trust the API for
// (link schemes, provider hosts, TOTP URIs, IDs that end up in a request path).
import * as z from "zod/mini";
import { UserFacingError } from "@/lib/errors";
import type { components } from "./schema.gen";
import { schemas } from "./schemas.zod.gen";

export { schemas };

/**
 * The signed-in person. GET /me adds what the shell paints first (the phone tab bar); a sign-in
 * reply is the plain account, so the app reads /me before showing the dashboard.
 */
export type Me = components["schemas"]["User"] & {
  tabBar?: TabBar;
  /** An administrator whose session must verify with a strong factor before the console opens. */
  adminStepUp?: boolean;
};
export type TabBar = components["schemas"]["TabBar"];
export type TabBarUpdate = components["schemas"]["TabBarUpdate"];
export type Passkey = components["schemas"]["Passkey"];
export type ReauthStatus = components["schemas"]["ReauthStatus"];
export type AppConsent = components["schemas"]["AppConsent"];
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

export type SyncJob = components["schemas"]["SyncJob"];
export type SyncOverview = components["schemas"]["SyncOverview"];

const mismatch = () => new UserFacingError("API 回應格式不符。請確認前後端契約。");

/** A parser for one response shape; a reply that does not match is an error the person sees. */
export function parseAs<T>(schema: z.ZodMiniType<T>): (value: unknown) => T {
  return (value) => {
    const result = schema.safeParse(value);
    if (!result.success) {
      console.warn("API response does not match the contract", result.error.issues);
      throw mismatch();
    }
    return result.data;
  };
}

/** The same for a list of one schema. */
export const parseListOf = <T>(schema: z.ZodMiniType<T>) => parseAs(z.array(schema));

/** `{ ok: true }`, the reply of most writes. */
export const parseOk = parseAs(schemas.Ok);

export const parseMe = parseAs(schemas.User);
export const parseFullMe = parseAs(schemas.Me);
export const parseTabBar = parseAs(schemas.TabBar);
export const parsePasskey = parseAs(schemas.Passkey);
export const parsePasskeys = parseListOf(schemas.Passkey);
export const parseReauthStatus = parseAs(schemas.ReauthStatus);
export const parseReauthResult = parseAs(schemas.ReauthResult);

/** The app a sign-in continues to, as the API names it; `name` is null when it cannot. */
export type SignInDestination = components["schemas"]["SignInDestination"];
export const parseSignInDestination = parseAs(schemas.SignInDestination);
export const parseOAuthProviders = parseListOf(schemas.OAuthProvider);
export const parseIdentities = parseListOf(schemas.LinkedIdentity);
export const parseAppConsents = parseListOf(schemas.AppConsent);

/** A provider authorization URL; only the two known provider hosts are accepted. */
export function parseOAuthRedirect(value: unknown): string {
  const url = new URL(parseAs(schemas.OAuthRedirect)(value).url);
  if (url.protocol !== "https:" || !["github.com", "discord.com"].includes(url.hostname))
    throw mismatch();
  return url.href;
}

export const parseMfaStatus = parseAs(schemas.MfaStatus);

export function parseTotpSetup(value: unknown): TotpSetup {
  const setup = parseAs(schemas.TotpSetup)(value);
  if (!setup.uri.startsWith("otpauth://totp/")) throw mismatch();
  return setup;
}

export const parseRecoveryCodes = (value: unknown) => parseAs(schemas.RecoveryCodes)(value).codes;
export const parseUserSecurity = parseAs(schemas.UserSecurity);
export const parseSessions = parseListOf(schemas.Session);

/** Only web addresses are opened from the dashboard: never `javascript:` or `data:`. */
export function webUrl(url: string): string {
  try {
    if (!["http:", "https:"].includes(new URL(url).protocol)) throw new TypeError("unsafe");
  } catch {
    throw new UserFacingError("應用網址不安全或格式不符。");
  }
  return url;
}

/** A link that may be a page of this site (`/…`) or a web address; never a script URL. */
export const safeHref = (url: string) =>
  url === "" || (url.startsWith("/") && !url.startsWith("//")) ? url : webUrl(url);

const safeMaintenance = (maintenance: DirectoryApp["maintenance"]) =>
  maintenance && {
    ...maintenance,
    alternativeUrl: maintenance.alternativeUrl && webUrl(maintenance.alternativeUrl),
  };
const safeLinks = <T extends { url: string }>(links: T[]) =>
  links.map((link) => ({ ...link, url: webUrl(link.url) }));

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** IDs that end up in a request path (icons, linked apps). */
export function safeId<T extends string | null>(id: T): T {
  if (id !== null && !uuid.test(id)) throw mismatch();
  return id;
}

const safeApp = (app: Application): Application => ({ ...app, url: webUrl(app.url) });
export const parseApp = (value: unknown) => safeApp(parseAs(schemas.Application)(value));
export const parseApps = (value: unknown) => parseListOf(schemas.Application)(value).map(safeApp);

export const parseDirectoryApps = (value: unknown): DirectoryApp[] =>
  parseListOf(schemas.DirectoryApplication)(value).map((app) => {
    if (app.lastOpenedAt !== null && !Number.isFinite(Date.parse(app.lastOpenedAt)))
      throw mismatch();
    return {
      ...app,
      url: webUrl(app.url),
      iconId: safeId(app.iconId),
      maintenance: safeMaintenance(app.maintenance),
      links: safeLinks(app.links),
    };
  });

const safeAdminApp = (app: AdminApp): AdminApp => ({
  ...app,
  url: webUrl(app.url),
  iconId: safeId(app.iconId),
  ssoApplicationId: safeId(app.ssoApplicationId),
  routeApplicationId: safeId(app.routeApplicationId),
  maintenance: safeMaintenance(app.maintenance),
  links: safeLinks(app.links),
});
export const parseAdminApp = (value: unknown) =>
  safeAdminApp(parseAs(schemas.AdminApplication)(value));
export const parseAdminApps = (value: unknown) =>
  parseListOf(schemas.AdminApplication)(value).map(safeAdminApp);

/** Where a list shows an app (categories, then 成員的應用, then 未分類). */
export type AppSection = DirectoryApp["section"];
export type AppOwner = components["schemas"]["AppOwner"];

export const parseUsers = parseListOf(schemas.User);
export const parseUserPage = parseAs(schemas.UserPage);
export const parseAudit = parseListOf(schemas.AuditEvent);
export const parseSyncJobs = parseListOf(schemas.SyncJob);
export const parseSyncOverview = parseAs(schemas.SyncOverview);
