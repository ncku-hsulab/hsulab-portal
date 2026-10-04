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

const loadApplicationsPage = () =>
  import("@/features/applications/pages/applications-page").then((module) => ({
    default: module.ApplicationsPage,
  }));
export const ApplicationsPage = lazy(loadApplicationsPage);

const loadRoutePlannerPage = () =>
  import("@/features/route-planner/pages/route-planner-page").then((module) => ({
    default: module.RoutePlannerPage,
  }));
export const RoutePlannerPage = lazy(loadRoutePlannerPage);

const loadSystemPage = () =>
  import("@/features/operations/pages/system-page").then((module) => ({
    default: module.SystemPage,
  }));
export const SystemPage = lazy(loadSystemPage);

const loadSyncPage = () =>
  import("@/features/operations/pages/sync-page").then((module) => ({ default: module.SyncPage }));
export const SyncPage = lazy(loadSyncPage);

const loadInfraPage = () =>
  import("@/features/operations/pages/infra-page").then((module) => ({
    default: module.InfraPage,
  }));
export const InfraPage = lazy(loadInfraPage);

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

const loaders: Record<RoutePath, () => Promise<unknown>> = {
  "/apps": loadAppsPage,
  "/mailbox": loadMailboxLivePage,
  "/account": loadAccountPage,
  "/security": loadSecurityOverviewPage,
  "/security/passkeys": loadPasskeysPage,
  "/security/authenticator": loadAuthenticatorPage,
  "/security/linked": loadLinkedAccountsPage,
  "/security/sessions": loadSessionsPage,
  "/admin/users": loadUsersPage,
  "/admin/apps": loadApplicationsPage,
  "/admin/routes": loadRoutePlannerPage,
  "/admin/system": loadSystemPage,
  "/admin/sync": loadSyncPage,
  "/admin/infra": loadInfraPage,
  "/admin/status": loadStatusPage,
  "/admin/audit": loadAuditPage,
};

/** Native module caching shares pointer preparation with React.lazy's import. */
export function prepareRouteComponent(route: RoutePath): Promise<unknown> {
  return loaders[route]().catch(() => undefined);
}
