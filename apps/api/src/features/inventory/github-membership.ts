import { z } from "zod";
import type { InventoryConfig } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { collectGithub, githubInstallationToken, InventoryError, transport } from "./providers.ts";

const personSchema = z.object({
  id: z.number().int().positive().safe(),
  login: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/),
});
const membershipSchema = z.object({
  role: z.enum(["admin", "member"]),
  state: z.enum(["active", "pending"]),
});
const teamMembershipSchema = z.object({
  role: z.enum(["member", "maintainer"]),
  state: z.enum(["active", "pending"]),
});
const invitationSchema = z.object({
  id: z.number().int().positive().safe(),
  login: z.string().nullable(),
  role: z.string(),
});

/** Reuses the inventory job. Only owner-verified identities drive outbound grants. */
export async function syncGithubMembership(
  db: Db,
  config: InventoryConfig,
  signal: AbortSignal,
  leaseValid: () => Promise<boolean>,
  send = fetch,
) {
  let requests = 0;
  const budgeted = ((...args: Parameters<typeof fetch>) => {
    if (++requests > 100) throw new InventoryError("limit_exceeded", 900);
    return send(...args);
  }) as typeof fetch;
  const token = await githubInstallationToken(config, signal, "write", budgeted);
  const call = transport("https://api.github.com", signal, budgeted);
  const org = config.SYNC_GITHUB_ORG;
  const base = `/orgs/${org}`;
  const identities = await db.externalIdentity.findMany({
    where: { provider: "GITHUB", user: { status: "ACTIVE", emailVerifiedAt: { not: null } } },
    include: { user: { select: { roles: { include: { role: true } } } } },
    take: 5001,
  });
  const grants = await db.githubGrant.findMany({
    where: { organization: org, state: { not: "revoked" } },
    take: 5001,
  });
  if (identities.length > 5000 || grants.length > 5000)
    throw new InventoryError("limit_exceeded", 900);
  // Do not guess ownership after a worker crash or an ambiguous provider response.
  if (grants.some((row) => ["applying", "review"].includes(row.state)))
    throw new InventoryError("membership_review_required", 900);
  const invitations: z.infer<typeof invitationSchema>[] = [];
  for (let page = 1; page <= 50; page++) {
    const rows = z
      .array(invitationSchema)
      .max(100)
      .parse(await call(`${base}/invitations?per_page=100&page=${page}`, token));
    invitations.push(...rows);
    if (rows.length < 100) break;
    if (page === 50) throw new InventoryError("limit_exceeded", 900);
  }
  if (config.SYNC_GITHUB_ADMIN_TEAM) {
    z.object({ slug: z.literal(config.SYNC_GITHUB_ADMIN_TEAM) }).parse(
      await call(`${base}/teams/${config.SYNC_GITHUB_ADMIN_TEAM}`, token),
    );
  }
  const desired = new Map(identities.map((identity) => [identity.providerUserId, identity]));
  const ids = new Set([...desired.keys(), ...grants.map((row) => row.providerUserId)]);
  let invited = 0,
    addedTeams = 0,
    removed = 0,
    reviews = 0;
  for (const id of ids) {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
      throw new InventoryError("invalid_provider_response");
    const person = personSchema.parse(await call(`/user/${id}`, token));
    if (String(person.id) !== id) throw new InventoryError("account_mismatch");
    const own = grants.filter((row) => row.providerUserId === id);
    const identity = desired.get(id);
    const wanted = new Set(identity ? [""] : []);
    if (
      identity &&
      config.SYNC_GITHUB_ADMIN_TEAM &&
      identity.user.roles.some((row) => row.role.key === "admin")
    )
      wanted.add(config.SYNC_GITHUB_ADMIN_TEAM);
    const rawMembership = await call(
      `${base}/memberships/${person.login}`,
      token,
      undefined,
      "GET",
      true,
    );
    const membership = rawMembership === null ? null : membershipSchema.parse(rawMembership);
    const pending = invitations.find(
      (row) => row.login?.toLowerCase() === person.login.toLowerCase(),
    );
    const orgGrant = own.find((row) => row.scope === "");
    // Stable IDs are resolved afresh; the cached username never selects the target.
    const mutate = async (
      scope: string,
      action: "add" | "remove",
      path: string,
      method: string,
      body?: object,
    ) => {
      if (signal.aborted || !(await leaseValid())) throw new InventoryError("lease_expired", 900);
      const live = await db.externalIdentity.findUnique({
        where: { provider_providerUserId: { provider: "GITHUB", providerUserId: id } },
        include: { user: { include: { roles: { include: { role: true } } } } },
      });
      const active = live?.user.status === "ACTIVE" && live.user.emailVerifiedAt !== null;
      const stillWanted = Boolean(
        active &&
        (scope === "" ||
          (scope === config.SYNC_GITHUB_ADMIN_TEAM &&
            live?.user.roles.some((row) => row.role.key === "admin"))),
      );
      if ((action === "add") !== stillWanted) throw new InventoryError("desired_state_changed", 60);
      const key = { organization: org, providerUserId: id, scope };
      await db.githubGrant.upsert({
        where: { organization_providerUserId_scope: key },
        create: { ...key, username: person.login, state: "applying" },
        update: { username: person.login, state: action === "add" ? "applying" : "revoking" },
      });
      await db.auditEvent.create({
        data: {
          action: `github.${scope ? "team" : "member"}.${action}`,
          targetType: "github-identity",
          targetId: id,
          outcome: "pending",
          detail: { organization: org, scope },
        },
      });
      // A removal is idempotent. Unknown additions stay in review rather than being adopted.
      const result = await call(path, token, body, method, action === "remove");
      const invitationId =
        scope === "" && action === "add" ? invitationSchema.parse(result).id : null;
      await db.$transaction([
        db.githubGrant.update({
          where: { organization_providerUserId_scope: key },
          data: { state: action === "add" ? "owned" : "revoked", invitationId },
        }),
        db.auditEvent.create({
          data: {
            action: `github.${scope ? "team" : "member"}.${action}`,
            targetType: "github-identity",
            targetId: id,
            outcome: "success",
            detail: { organization: org, scope },
          },
        }),
      ]);
    };
    if (identity && !membership && !pending) {
      await mutate("", "add", `${base}/invitations`, "POST", {
        invitee_id: person.id,
        role: "direct_member",
      });
      invited++;
      continue; // Team grants begin after the owner accepts the organization invitation.
    }
    for (const scope of new Set([...wanted, ...own.map((row) => row.scope)])) {
      const grant = own.find((row) => row.scope === scope);
      if (scope === "") {
        if (wanted.has(scope) || !grant) continue;
        if (membership?.role === "admin" || (pending && pending.role !== "direct_member")) {
          reviews++;
          continue;
        }
        // Only the exact invitation created by Portal may be cancelled.
        if (pending && grant.invitationId !== pending.id) {
          reviews++;
          continue;
        }
        if (membership?.state === "active")
          await mutate("", "remove", `${base}/members/${person.login}`, "DELETE");
        else if (pending) await mutate("", "remove", `${base}/invitations/${pending.id}`, "DELETE");
        else
          await db.githubGrant.update({
            where: {
              organization_providerUserId_scope: { organization: org, providerUserId: id, scope },
            },
            data: { state: "revoked" },
          });
        removed++;
      } else {
        const raw = await call(
          `${base}/teams/${scope}/memberships/${person.login}`,
          token,
          undefined,
          "GET",
          true,
        );
        const team = raw === null ? null : teamMembershipSchema.parse(raw);
        if (wanted.has(scope) && !team && membership?.state === "active") {
          await mutate(scope, "add", `${base}/teams/${scope}/memberships/${person.login}`, "PUT", {
            role: "member",
          });
          addedTeams++;
        } else if (!wanted.has(scope) && grant) {
          if (team?.role === "maintainer") {
            reviews++;
            continue;
          }
          await mutate(
            scope,
            "remove",
            `${base}/teams/${scope}/memberships/${person.login}`,
            "DELETE",
          );
          removed++;
        }
      }
    }
    if (orgGrant && membership?.role === "admin") reviews++;
  }
  const snapshot = await collectGithub(org, token, signal, budgeted);
  return { ...snapshot, membership: { invited, addedTeams, removed, reviews } };
}
