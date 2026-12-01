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
    case "/apps":
      reads.push(prepare(["apps"], getApps));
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
    // Both lists show the same entries: apps, the routes behind some of them, the categories.
    case "/admin/apps":
    case "/admin/routes":
    case "/services/apps":
    case "/services/routes":
      reads.push(
        prepare(["admin", "apps"], getAdminApps),
        // The routes client stays in the catalog chunk until a list is opened.
        prepare(["admin", "app-routes"], (signal) =>
          import("@/features/app-routes/client").then((module) => module.loadAppRoutes(signal)),
        ),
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
