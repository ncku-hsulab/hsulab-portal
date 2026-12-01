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

const loadAccountPage = () =>
  import("@/features/account/pages/account-page").then((module) => ({
    default: module.AccountPage,
  }));
export const AccountPage = lazy(loadAccountPage);
const loadNasAccountPage = () =>
  import("@/features/nas/account-page").then((module) => ({ default: module.NasAccountPage }));
export const NasAccountPage = lazy(loadNasAccountPage);
const loadNasAdminPage = () =>
  import("@/features/nas/admin-page").then((module) => ({ default: module.NasAdminPage }));
export const NasAdminPage = lazy(loadNasAdminPage);
const loadMyTokensPage = () =>
  import("@/features/access-tokens/tokens-page").then((module) => ({
    default: module.MyTokensPage,
  }));
export const MyTokensPage = lazy(loadMyTokensPage);
const loadAdminTokensPage = () =>
  import("@/features/access-tokens/tokens-page").then((module) => ({
    default: module.AdminTokensPage,
  }));
export const AdminTokensPage = lazy(loadAdminTokensPage);

const loadInboxPage = () =>
  import("@/features/notifications/inbox-page").then((module) => ({ default: module.InboxPage }));
export const InboxPage = lazy(loadInboxPage);
const loadNotificationSettingsPage = () =>
  import("@/features/notifications/settings-page").then((module) => ({
    default: module.NotificationSettingsPage,
  }));
export const NotificationSettingsPage = lazy(loadNotificationSettingsPage);

const loadSecurityOverviewPage = () =>
  import("@/features/account/pages/security-overview-page").then((module) => ({
    default: module.SecurityOverviewPage,
  }));
export const SecurityOverviewPage = lazy(loadSecurityOverviewPage);

const loadPasskeysPage = () =>
  import("@/features/account/pages/passkeys-page").then((module) => ({
    default: module.PasskeysPage,
  }));
export const PasskeysPage = lazy(loadPasskeysPage);

const loadAuthenticatorPage = () =>
  import("@/features/account/pages/authenticator-page").then((module) => ({
    default: module.AuthenticatorPage,
  }));
export const AuthenticatorPage = lazy(loadAuthenticatorPage);

const loadLinkedAccountsPage = () =>
  import("@/features/account/pages/linked-accounts-page").then((module) => ({
    default: module.LinkedAccountsPage,
  }));
export const LinkedAccountsPage = lazy(loadLinkedAccountsPage);

const loadSessionsPage = () =>
  import("@/features/account/pages/sessions-page").then((module) => ({
    default: module.SessionsPage,
  }));
export const SessionsPage = lazy(loadSessionsPage);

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

const loadCliPage = () =>
  import("@/features/cli/cli-page").then((module) => ({ default: module.CliPage }));
export const CliPage = lazy(loadCliPage);
const loadCliDevicesPage = () =>
  import("@/features/cli/cli-devices-page").then((module) => ({ default: module.CliDevicesPage }));
export const CliDevicesPage = lazy(loadCliDevicesPage);

const loadGatewayDocsPage = () =>
  import("@/features/integration-docs/gateway-docs-page").then((module) => ({
    default: module.GatewayDocsPage,
  }));
export const GatewayDocsPage = lazy(loadGatewayDocsPage);

const loadConnectPage = () =>
  import("@/features/connect/connect-page").then((module) => ({ default: module.ConnectPage }));
export const ConnectPage = lazy(loadConnectPage);
const loadSigningDevicesPage = () =>
  import("@/features/connect/signing-devices/signing-devices-page").then((module) => ({
    default: module.SigningDevicesPage,
  }));
export const SigningDevicesPage = lazy(loadSigningDevicesPage);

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
  "/account": loadAccountPage,
  "/account/nas": loadNasAccountPage,
  "/account/notifications": loadNotificationSettingsPage,
  "/notifications": loadInboxPage,
  "/admin/nas": loadNasAdminPage,
  "/security/tokens": loadMyTokensPage,
  "/admin/tokens": loadAdminTokensPage,
  "/security": loadSecurityOverviewPage,
  "/security/passkeys": loadPasskeysPage,
  "/security/authenticator": loadAuthenticatorPage,
  "/security/linked": loadLinkedAccountsPage,
  "/security/sessions": loadSessionsPage,
  "/cli": loadCliPage,
  "/cli/devices": loadCliDevicesPage,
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
  "/security/signing": loadSigningDevicesPage,
};

/** Native module caching shares pointer preparation with React.lazy's import. */
export function prepareRouteComponent(route: RoutePath): Promise<unknown> {
  return loaders[route]().catch(() => undefined);
}
