import { z } from "zod";
import type { NasAccount } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import { assertOwnership } from "./accounts.ts";
import { dsmRequest, dsmUser, NasError, type DsmSession } from "./dsm.ts";

/** Everyone's home folders, and the name each person's own one has over SMB. */
const HOMES = "homes";
export const HOME = "home";

const permissionSchema = z.object({
  name: z.string().min(1),
  /** What the person's groups give: "rw", "ro", "-" (nothing) or "cu" (custom). */
  inherit: z.string(),
  is_deny: z.boolean(),
  is_custom: z.boolean(),
  is_writable: z.boolean(),
  is_readonly: z.boolean(),
});
export type SharePermission = Omit<z.infer<typeof permissionSchema>, "name">;
export type FolderAccess = "READ_WRITE" | "READ_ONLY";
export type NasFolder = { name: string; description: string; access: FolderAccess };

/**
 * What a person may do in a shared folder, or null when Portal cannot say they may open it.
 *
 * - Their own entry decides; without one (every flag false) their groups' right does.
 * - Deny wins over everything else.
 * - A custom right (an ACL edited by hand) or a value DSM may add later, theirs or their groups',
 *   is null: it may hold a deny, so the folder is not listed even beside an entry of their own.
 * - An entry that is both writable and read-only counts as read-only.
 */
export function effectiveAccess(share: SharePermission): FolderAccess | null {
  if (share.is_deny || share.is_custom || !["rw", "ro", "-"].includes(share.inherit)) return null;
  if (share.is_readonly) return "READ_ONLY";
  if (share.is_writable) return "READ_WRITE";
  if (share.inherit === "rw") return "READ_WRITE";
  if (share.inherit === "ro") return "READ_ONLY";
  return null;
}

const PAGE = 100;
const MAX_SHARES = 1000;

/** Every shared folder with this person's right to it, page by page. */
async function sharePermissions(config: Config, sid: DsmSession, username: string) {
  const shares: z.infer<typeof permissionSchema>[] = [];
  for (;;) {
    const page = z
      .object({ total: z.number().int().nonnegative(), shares: z.array(permissionSchema) })
      .parse(
        await dsmRequest(
          config,
          "SYNO.Core.Share.Permission",
          "list_by_user",
          {
            name: username,
            user_group_type: "local_user",
            offset: shares.length,
            limit: PAGE,
          },
          sid,
        ),
      );
    shares.push(...page.shares);
    if (shares.length >= page.total) return shares;
    // A page that adds nothing, or an endless list: an incomplete answer is not shown as complete.
    if (page.shares.length === 0 || shares.length >= MAX_SHARES)
      throw new NasError("nas_invalid_response");
  }
}

/**
 * The folders this person can open over SMB: their own `home` first, then the shared folders by
 * name. Read-only. Folders they cannot open and hidden ones are left out here, so their names
 * never leave the server; `homes` (everyone's home folders) is never listed.
 */
export async function listNasFolders(
  config: Config,
  sid: DsmSession,
  account: Pick<NasAccount, "userId" | "username" | "nasUid">,
): Promise<NasFolder[]> {
  const remote = await dsmUser(config, sid, account.username);
  assertOwnership(config, account, remote);
  if (remote.expired !== "normal") throw new NasError("nas_account_disabled");
  const permissions = await sharePermissions(config, sid, account.username);
  const listed = z
    .object({
      shares: z.array(z.object({ name: z.string(), desc: z.string(), hidden: z.boolean() })),
    })
    .parse(
      await dsmRequest(
        config,
        "SYNO.Core.Share",
        "list",
        { shareType: "all", additional: ["hidden"] },
        sid,
      ),
    );
  const details = new Map(listed.shares.map((share) => [share.name, share]));
  const folders = new Map<string, NasFolder>();
  for (const share of permissions) {
    if ([HOME, HOMES].includes(share.name.toLowerCase())) continue;
    const access = effectiveAccess(share);
    const detail = details.get(share.name);
    // Without its details nobody can tell whether it is hidden, so it is left out too.
    if (!access || !detail || detail.hidden) continue;
    folders.set(share.name, { name: share.name, description: detail.desc.trim(), access });
  }
  return [
    { name: HOME, description: "", access: "READ_WRITE" },
    ...[...folders.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-Hant")),
  ];
}
