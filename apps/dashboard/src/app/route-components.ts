import { lazy } from "react";
import { timedImport } from "@/lib/slow-requests";
import type { RoutePath } from "./routes";

const loadAppsPage = () =>
  import("@/features/apps/pages/apps-page").then((module) => ({ default: module.AppsPage }));
export const AppsPage = lazy(timedImport("AppsPage", loadAppsPage));

const loadMailboxLivePage = () =>
  import("@/features/mailbox/pages/mailbox-live-page").then((module) => ({
    default: module.MailboxLivePage,
  }));
export const MailboxLivePage = lazy(timedImport("MailboxLivePage", loadMailboxLivePage));

// 個人設定 › 個人資料 · 通知設定: one section, so its tabs never reload.
const loadAccountSection = () =>
  import("@/features/account/account-section").then((module) => ({
    default: module.AccountSection,
  }));
export const AccountSection = lazy(timedImport("AccountSection", loadAccountSection));
const loadNasPage = () =>
  import("@/features/nas/nas-page").then((module) => ({ default: module.NasPage }));
export const NasPage = lazy(timedImport("NasPage", loadNasPage));
const loadNasAdminPage = () =>
  import("@/features/nas/admin-page").then((module) => ({ default: module.NasAdminPage }));
export const NasAdminPage = lazy(timedImport("NasAdminPage", loadNasAdminPage));
const loadAdminTokensPage = () =>
  import("@/features/access-tokens/tokens-page").then((module) => ({
    default: module.AdminTokensPage,
  }));
export const AdminTokensPage = lazy(timedImport("AdminTokensPage", loadAdminTokensPage));

const loadAnnouncementsPage = () =>
  import("@/features/announcements/announcements-page").then((module) => ({
    default: module.AnnouncementsPage,
  }));
export const AnnouncementsPage = lazy(loadAnnouncementsPage);

const loadInboxPage = () =>
  import("@/features/notifications/inbox-page").then((module) => ({ default: module.InboxPage }));
export const InboxPage = lazy(timedImport("InboxPage", loadInboxPage));

// 帳號安全 and its sub-nav (Passkey … 簽名裝置): one section, so its tabs never reload.
const loadSecuritySection = () =>
  import("@/features/account/security-section").then((module) => ({
    default: module.SecuritySection,
  }));
export const SecuritySection = lazy(timedImport("SecuritySection", loadSecuritySection));

// The recovery screen (an administrator reset the account's MFA): Passkey or authenticator.
const loadRecoveryScreen = () =>
  import("@/features/account/pages/recovery-screen").then((module) => ({
    default: module.RecoveryScreen,
  }));
export const RecoveryScreen = lazy(timedImport("RecoveryScreen", loadRecoveryScreen));

const loadUsersPage = () =>
  import("@/features/users/pages/users-page").then((module) => ({ default: module.UsersPage }));
export const UsersPage = lazy(timedImport("UsersPage", loadUsersPage));

// 應用目錄 and 應用路由 are two lists over the same entry pages.
const loadCatalogPage = () =>
  import("@/features/catalog/catalog-page").then((module) => ({
    default: module.CatalogPage,
  }));
export const CatalogPage = lazy(timedImport("CatalogPage", loadCatalogPage));

const loadMailboxAdminPage = () =>
  import("@/features/mailbox-admin/pages/mailbox-admin-page").then((module) => ({
    default: module.MailboxAdminPage,
  }));
export const MailboxAdminPage = lazy(timedImport("MailboxAdminPage", loadMailboxAdminPage));

const loadSystemPage = () =>
  import("@/features/operations/pages/system-page").then((module) => ({
    default: module.SystemPage,
  }));
export const SystemPage = lazy(timedImport("SystemPage", loadSystemPage));

const loadSyncPage = () =>
  import("@/features/operations/pages/sync-page").then((module) => ({ default: module.SyncPage }));
export const SyncPage = lazy(timedImport("SyncPage", loadSyncPage));

const loadStatusPage = () =>
  import("@/features/operations/pages/status-page").then((module) => ({
    default: module.StatusPage,
  }));
export const StatusPage = lazy(timedImport("StatusPage", loadStatusPage));

const loadAuditPage = () =>
  import("@/features/operations/pages/audit-page").then((module) => ({
    default: module.AuditPage,
  }));
export const AuditPage = lazy(timedImport("AuditPage", loadAuditPage));

const loadNotificationLogPage = () =>
  import("@/features/notifications/log-page").then((module) => ({
    default: module.AdminNotificationLogPage,
  }));
export const NotificationLogPage = lazy(
  timedImport("NotificationLogPage", loadNotificationLogPage),
);

const loadCliSection = () =>
  import("@/features/cli/cli-section").then((module) => ({ default: module.CliSection }));
export const CliSection = lazy(timedImport("CliSection", loadCliSection));

const loadConnectPage = () =>
  import("@/features/connect/connect-page").then((module) => ({ default: module.ConnectPage }));
export const ConnectPage = lazy(timedImport("ConnectPage", loadConnectPage));

const loadConsoleOverview = () =>
  import("@/features/overview/console-overview").then((module) => ({
    default: module.ConsoleOverview,
  }));
export const ConsoleOverview = lazy(timedImport("ConsoleOverview", loadConsoleOverview));

const loaders: Record<RoutePath, () => Promise<unknown>> = {
  "/": loadAppsPage,
  "/admin": loadConsoleOverview,
  "/services/apps": loadCatalogPage,
  "/admin/connect": loadConnectPage,
  "/mailbox": loadMailboxLivePage,
  "/account": loadAccountSection,
  "/account/notifications": loadAccountSection,
  "/nas": loadNasPage,
  "/notifications": loadInboxPage,
  "/announcements": loadAnnouncementsPage,
  "/admin/nas": loadNasAdminPage,
  "/security/tokens": loadSecuritySection,
  "/security/apps": loadSecuritySection,
  "/security/cli-sessions": loadSecuritySection,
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
  "/admin/mailboxes": loadMailboxAdminPage,
  "/admin/system": loadSystemPage,
  "/admin/sync": loadSyncPage,
  "/status": loadStatusPage,
  "/admin/audit": loadAuditPage,
  "/admin/notifications": loadNotificationLogPage,
  // 說明文件 is the docs site (opened in a new tab): no page to load.
  "/docs": () => Promise.resolve(),
  "/connect": loadConnectPage,
  "/security/devices": loadSecuritySection,
};

/** Native module caching shares pointer preparation with React.lazy's import. */
export function prepareRouteComponent(route: RoutePath): Promise<unknown> {
  return loaders[route]().catch(() => undefined);
}
