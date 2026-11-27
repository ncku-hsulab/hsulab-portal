import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { directoryWhere } from "../directory/access.ts";
import { manageableAppsWhere, type AppActor } from "./app-access.ts";

/** Where new apps and routes are listed unless another category is chosen. */
export const DEFAULT_CATEGORY = "實驗室服務";

/**
 * The one category list behind every picker (bookmarks, SSO apps and routes alike).
 *
 * Administrators get every category in use. Members get what they already see in 我的應用
 * plus the categories of the apps they manage, so the list never reveals other people's
 * unlisted drafts. The default category always comes first.
 */
export async function sharedCategories(
  db: Db,
  config: Config,
  auth: AppActor & { roles: string[] },
): Promise<string[]> {
  const rows = await db.application.findMany({
    // An empty filter inside OR does not match everything, so administrators skip it.
    where: hasAdminRole(auth)
      ? {}
      : {
          OR: [
            await directoryWhere(db, config.NAS_OIDC_CLIENT_ID, auth.user, auth.roles),
            manageableAppsWhere(auth),
          ],
        },
    distinct: ["category"],
    select: { category: true },
  });
  const others = rows
    .map((row) => row.category)
    .filter((category) => category !== DEFAULT_CATEGORY)
    .sort((a, b) => a.localeCompare(b, "zh-Hant"));
  return [DEFAULT_CATEGORY, ...others];
}
