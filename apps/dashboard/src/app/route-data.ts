import type { QueryKey } from "@tanstack/react-query";
import {
  getApps,
  getAdminApps,
  getAppCategories,
  getSyncOverview,
  getPasskeys,
  getMfaStatus,
  getIdentities,
  getSessions,
  getOAuthProviders,
  getDirectorySettings,
} from "@/api/client";
import { queryClient } from "@/lib/query-client";
import { getMailboxes } from "@/features/mailbox/client";
import { messageList } from "@/features/mailbox/messages-query";
import { auditList } from "@/features/operations/audit-list";
import { userList } from "@/features/users/lib/user-list";
import { cursorListOptions, type CursorList } from "@/hooks/use-cursor-list";
import { loadGithubPeople } from "@/features/operations/client";
import { loadMonitoring } from "@/features/operations/status/client";
import { loadMailboxAdmin } from "@/features/mailbox-admin/client";
import { getMyNas, getNasOverview } from "@/features/nas/client";
import type { RoutePath } from "./routes";
import { loadAppRoutes } from "@/features/app-routes/client";
import { loadActiveAlerts } from "@/features/overview/client";
import { getTokens } from "@/features/access-tokens/client";
import { getApiTokens } from "@/features/api-tokens/client";
import { announcementKeys, getAnnouncements } from "@/features/announcements/client";
import {
  getInbox,
  getNotificationSettings,
  notificationSettingsKey,
} from "@/features/notifications/client";
import { inboxKey } from "@/features/notifications/notification-bell";
import { countUsers } from "@/features/users/lib/user-list";
import { adminRosterKey, loadAdminRoster } from "@/features/administrators/client";
import { loadBackups, loadServiceStatus } from "@/features/operations/client";

function prepare<T>(key: QueryKey, load: (signal: AbortSignal) => Promise<T>) {
  // Repeated pointer/focus events must not retry an already failed preparation.
  // The visible page keeps its error and offers an explicit refetch.
  const state = queryClient.getQueryState(key);
  if (state?.status === "error" && state.fetchStatus === "idle") return Promise.resolve();
  // Shares the pages' session cache and in-flight work; failures remain visible in useResource.
  return queryClient.prefetchQuery({
    queryKey: key,
    queryFn: ({ signal }) => load(AbortSignal.any([signal, AbortSignal.timeout(15_000)])),
    retry: false,
  });
}

/** The first page of a cursor list, in the same cache entry the page grows. */
function prepareList<TPage, TItem>(list: CursorList<TPage, TItem>) {
  const state = queryClient.getQueryState(list.queryKey);
  if (state?.status === "error" && state.fetchStatus === "idle") return Promise.resolve();
  const options = cursorListOptions(list);
  return queryClient.prefetchInfiniteQuery({
    ...options,
    queryFn: (context) =>
      list.fetchPage(
        context.pageParam,
        AbortSignal.any([context.signal, AbortSignal.timeout(15_000)]),
      ),
    retry: false,
  });
}

/** Prepare the destination's reads in the session cache without blocking navigation. */
export async function prepareRouteData(route: RoutePath, canManage: boolean): Promise<void> {
  // Admin pages and 服務狀態 (members and admins) are read only by those who may open them.
  if ((route.startsWith("/admin") || route === "/status") && !canManage) return;
  const reads: Promise<void>[] = [];
  switch (route) {
    case "/account/nas":
      reads.push(prepare(["nas", "me"], getMyNas));
      break;
    case "/admin/nas":
      reads.push(prepare(["nas", "admin"], getNasOverview));
      break;
    case "/":
      // The list waits for both answers, so both are read ahead.
      reads.push(
        prepare(["apps"], getApps),
        prepare(["me", "directory-settings"], getDirectorySettings),
      );
      break;
    case "/account":
    case "/account/notifications":
      reads.push(
        prepare(notificationSettingsKey, getNotificationSettings),
        prepare(["nas", "me"], getMyNas),
      );
      break;
    case "/announcements":
      reads.push(
        prepare(announcementKeys.list("current"), (signal) => getAnnouncements("current", signal)),
      );
      break;
    case "/notifications":
      reads.push(
        prepareList({
          queryKey: [...inboxKey, "all", "all"],
          fetchPage: (cursor: string | undefined, signal: AbortSignal) =>
            getInbox({ before: cursor, unreadOnly: false }, signal),
          nextCursor: (page) => page.nextCursor,
          items: (page) => page.items,
        }),
      );
      break;
    case "/security/tokens":
    case "/admin/tokens": {
      const scope = route === "/admin/tokens" ? "admin" : "me";
      reads.push(
        prepare(["access-tokens", scope], (signal) => getTokens(scope, signal)),
        prepare(["api-tokens", scope], (signal) => getApiTokens(scope, signal)),
      );
      break;
    }
    case "/admin":
      reads.push(
        prepare(["admin", "alerts", "active"], loadActiveAlerts),
        prepare(["admin", "users", "count", "pending"], (signal) =>
          countUsers({ status: "PENDING" }, signal),
        ),
        prepare(["admin", "users", "count", "passkeyless"], (signal) =>
          countUsers({ status: "ACTIVE", passkey: "no" }, signal),
        ),
        prepare(["admin", "users", "count", "all"], (signal) => countUsers({}, signal)),
        prepare(["admin", "status", "backups"], loadBackups),
        prepare(["admin", "app-routes"], loadAppRoutes),
        prepare(["admin", "apps"], getAdminApps),
        prepare(["admin", "mailboxes"], loadMailboxAdmin),
        prepare(["status", "monitoring"], loadMonitoring),
      );
      break;
    case "/admin/system":
      reads.push(
        prepare(["admin", "status"], loadServiceStatus),
        prepare(["admin", "status", "backups"], loadBackups),
        prepare(["admin", "app-routes"], loadAppRoutes),
      );
      break;
    // Connect's own client loads with the section; its reads share the section's cache keys.
    case "/connect":
    case "/admin/connect":
      reads.push(
        import("@/features/connect/api/client").then(({ listMachines }) =>
          Promise.all([
            prepare(["connect", "machines", "mine"], (signal) => listMachines("mine", signal)),
            route === "/admin/connect"
              ? prepare(["connect", "machines", "all"], (signal) => listMachines("all", signal))
              : undefined,
          ]).then(() => undefined),
        ),
      );
      break;
    case "/mailbox": {
      const filter = { mailboxId: "all", folder: "inbox", query: "", unreadOnly: false } as const;
      reads.push(prepare(["mailbox", "mailboxes"], getMailboxes));
      reads.push(prepareList(messageList(filter)));
      break;
    }
    case "/security":
      reads.push(
        prepare(["account", "passkeys"], getPasskeys),
        prepare(["account", "mfa"], getMfaStatus),
        prepare(["account", "identities"], getIdentities),
        prepare(["account", "sessions"], getSessions),
      );
      break;
    case "/security/passkeys":
      reads.push(prepare(["account", "passkeys"], getPasskeys));
      break;
    case "/security/authenticator":
      reads.push(prepare(["account", "mfa"], getMfaStatus));
      break;
    case "/security/linked":
      reads.push(
        prepare(["account", "identities"], getIdentities),
        prepare(["oauth-providers"], getOAuthProviders),
      );
      break;
    case "/security/sessions":
    case "/cli/devices":
      reads.push(prepare(["account", "sessions"], getSessions));
      break;
    case "/admin/users":
      reads.push(prepareList(userList("")));
      break;
    case "/admin/administrators":
      reads.push(prepare(adminRosterKey, loadAdminRoster));
      break;
    // Both lists show the same entries: apps, the routes behind some of them, the categories.
    case "/admin/apps":
    case "/services/apps":
      reads.push(
        prepare(["admin", "apps"], getAdminApps),
        prepare(["admin", "app-routes"], loadAppRoutes),
        prepare(["admin", "app-categories"], getAppCategories),
      );
      break;
    case "/admin/mailboxes":
      reads.push(prepare(["admin", "mailboxes"], loadMailboxAdmin));
      break;
    case "/admin/sync":
      reads.push(
        prepare(["admin", "sync"], getSyncOverview),
        prepare(["admin", "sync", "github-people"], loadGithubPeople),
      );
      break;
    case "/status":
      reads.push(prepare(["status", "monitoring"], loadMonitoring));
      break;
    case "/admin/audit":
      reads.push(prepareList(auditList));
      break;
  }
  await Promise.all(reads);
}
