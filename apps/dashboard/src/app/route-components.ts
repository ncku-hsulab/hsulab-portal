import { lazy } from "react";
import type { RoutePath } from "./routes";

const loadAppsPage = () =>
  import("@/features/apps/pages/apps-page").then((module) => ({ default: module.AppsPage }));
export const AppsPage = lazy(loadAppsPage);

const loadMailboxLivePage = () =>
  import("@/features/mailbox/pages/mailbox-live-page").then((module) => ({
    default: module.MailboxLivePage,
  }));
export const MailboxLivePage = lazy(loadMailboxLivePage);

// 個人資料 › 個人資料 · 通知設定 · NAS 帳號: one section, so its tabs never reload.
const loadAccountSection = () =>
  import("@/features/account/account-section").then((module) => ({
    default: module.AccountSection,
  }));
export const AccountSection = lazy(loadAccountSection);
const loadNasAdminPage = () =>
  import("@/features/nas/admin-page").then((module) => ({ default: module.NasAdminPage }));
export const NasAdminPage = lazy(loadNasAdminPage);
const loadAdminTokensPage = () =>
  import("@/features/access-tokens/tokens-page").then((module) => ({
    default: module.AdminTokensPage,
  }));
export const AdminTokensPage = lazy(loadAdminTokensPage);

const loadInboxPage = () =>
  import("@/features/notifications/inbox-page").then((module) => ({ default: module.InboxPage }));
export const InboxPage = lazy(loadInboxPage);

// 帳號安全 and its sub-nav (Passkey … 簽名裝置): one section, so its tabs never reload.
const loadSecuritySection = () =>
  import("@/features/account/security-section").then((module) => ({
    default: module.SecuritySection,
  }));
export const SecuritySection = lazy(loadSecuritySection);

// Also the recovery screen (an administrator reset the authenticator).
const loadAuthenticatorPage = () =>
  import("@/features/account/pages/authenticator-page").then((module) => ({
    default: module.AuthenticatorPage,
  }));
export const AuthenticatorPage = lazy(loadAuthenticatorPage);

const loadUsersPage = () =>
  import("@/features/users/pages/users-page").then((module) => ({ default: module.UsersPage }));
export const UsersPage = lazy(loadUsersPage);

// 應用目錄 and 應用路由 are two lists over the same entry pages.
const loadCatalogPage = () =>
  import("@/features/catalog/catalog-page").then((module) => ({
    default: module.CatalogPage,
  }));
export const CatalogPage = lazy(loadCatalogPage);

const loadMailboxAdminPage = () =>
  import("@/features/mailbox-admin/pages/mailbox-admin-page").then((module) => ({
    default: module.MailboxAdminPage,
  }));
export const MailboxAdminPage = lazy(loadMailboxAdminPage);

const loadSystemPage = () =>
  import("@/features/operations/pages/system-page").then((module) => ({
    default: module.SystemPage,
  }));
export const SystemPage = lazy(loadSystemPage);

const loadSyncPage = () =>
  import("@/features/operations/pages/sync-page").then((module) => ({ default: module.SyncPage }));
export const SyncPage = lazy(loadSyncPage);

const loadStatusPage = () =>
  import("@/features/operations/pages/status-page").then((module) => ({
    default: module.StatusPage,
  }));
export const StatusPage = lazy(loadStatusPage);

const loadAuditPage = () =>
  import("@/features/operations/pages/audit-page").then((module) => ({
    default: module.AuditPage,
  }));
export const AuditPage = lazy(loadAuditPage);

const loadCliSection = () =>
  import("@/features/cli/cli-section").then((module) => ({ default: module.CliSection }));
export const CliSection = lazy(loadCliSection);

const loadGatewayDocsPage = () =>
  import("@/features/integration-docs/gateway-docs-page").then((module) => ({
    default: module.GatewayDocsPage,
  }));
export const GatewayDocsPage = lazy(loadGatewayDocsPage);

const loadConnectPage = () =>
  import("@/features/connect/connect-page").then((module) => ({ default: module.ConnectPage }));
export const ConnectPage = lazy(loadConnectPage);

const loadWorkspaceOverview = () =>
  import("@/features/overview/workspace-overview").then((module) => ({
    default: module.WorkspaceOverview,
  }));
export const WorkspaceOverview = lazy(loadWorkspaceOverview);
const loadConsoleOverview = () =>
  import("@/features/overview/console-overview").then((module) => ({
    default: module.ConsoleOverview,
  }));
export const ConsoleOverview = lazy(loadConsoleOverview);

const loaders: Record<RoutePath, () => Promise<unknown>> = {
  "/": loadWorkspaceOverview,
  "/admin": loadConsoleOverview,
  "/services/apps": loadCatalogPage,
  "/services/routes": loadCatalogPage,
  "/admin/connect": loadConnectPage,
  "/apps": loadAppsPage,
  "/mailbox": loadMailboxLivePage,
  "/account": loadAccountSection,
  "/account/nas": loadAccountSection,
  "/account/notifications": loadAccountSection,
  "/notifications": loadInboxPage,
  "/admin/nas": loadNasAdminPage,
  "/security/tokens": loadSecuritySection,
  "/admin/tokens": loadAdminTokensPage,
  "/security": loadSecuritySection,
  "/security/passkeys": loadSecuritySection,
  "/security/authenticator": loadSecuritySection,
  "/security/linked": loadSecuritySection,
  "/security/sessions": loadSecuritySection,
  "/cli": loadCliSection,
  "/cli/devices": loadCliSection,
  "/admin/users": loadUsersPage,
  "/admin/apps": loadCatalogPage,
  "/admin/routes": loadCatalogPage,
  "/admin/mailboxes": loadMailboxAdminPage,
  "/admin/system": loadSystemPage,
  "/admin/sync": loadSyncPage,
  "/status": loadStatusPage,
  "/admin/audit": loadAuditPage,
  "/docs/gateway": loadGatewayDocsPage,
  "/connect": loadConnectPage,
  "/security/signing": loadSecuritySection,
};

/** Native module caching shares pointer preparation with React.lazy's import. */
export function prepareRouteComponent(route: RoutePath): Promise<unknown> {
  return loaders[route]().catch(() => undefined);
}
