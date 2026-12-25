import { createRoute, z } from "@hono/zod-openapi";
import { LIMITS } from "../../lib/api-policy.ts";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext, isRecentlyVerified } from "../../http/context.ts";
import type { NasAccount } from "../../generated/prisma/client.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { accountView, acceptablePassword, nasTierGroups, setNasPassword } from "./accounts.ts";
import {
  machineAccountsSchema,
  nasAccountSchema,
  nasFoldersSchema,
  nasLinksSchema,
  nasOverviewSchema,
  nasPasswordChangeSchema,
  nasStrengthInput,
  nasStrengthSchema,
} from "./contracts.ts";
import { nasConfigured, NasError, passwordStrength, withDsm } from "./dsm.ts";
import { listNasFolders, type NasFolder } from "./folders.ts";
import { clearNasVault, NAS_VAULT_PURPOSE, Stale, vaultAssertionVerifier } from "./vault.ts";
import { overLimit } from "../../lib/rate-limit.ts";
import { shortCache, waitAtMost } from "../../lib/short-cache.ts";

const raw = (value: string) => Buffer.from(value, "base64url");

export function registerNasRoutes({
  app,
  db,
  config,
  origin,
  authenticateRequest,
}: RouteContext): void {
  const verifyVault = vaultAssertionVerifier(db, new URL(config.PUBLIC_ORIGIN).hostname, origin);
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
    409: json(errorSchema),
    429: json(errorSchema),
    503: json(errorSchema),
  };
  const links = {
    dsmUrl: config.NAS_DSM_URL,
    smbPath: config.NAS_API_ORIGIN ? `\\\\${new URL(config.NAS_API_ORIGIN).hostname}\\home` : null,
  };
  /** Per-person request budgets across API replicas; strength checks have their own. */
  const requests = LIMITS.nasRequest;
  const strengthChecks = LIMITS.nasStrength;
  /** Folder lists by binding, so opening the page does not sign in to DSM each time. */
  const folderLists = shortCache<NasFolder[]>(Date.now, 60_000, 0);
  /** A folder list is several DSM calls of up to 10 s each; nobody waits for their sum. */
  const FOLDERS_WAIT_MS = 15_000;
  const budget = async (actorId: string, rule = requests) => !(await overLimit(db, rule, actorId));
  /** The folders of an ACTIVE binding, from memory when recent; throws NasError or ZodError. */
  const readFolders = (account: NasAccount) =>
    waitAtMost(
      folderLists(`${account.userId}:${account.username}:${account.version}`, async () => {
        // Only a read that reaches DSM counts; one answered from memory costs nothing.
        if (!(await budget(account.userId))) throw new NasError("rate_limited");
        return withDsm(config, (sid) => listNasFolders(config, sid, account));
      }),
      FOLDERS_WAIT_MS,
      new NasError("nas_timeout"),
    );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/nas",
      responses: { 200: json(nasOverviewSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const accounts = await db.nasAccount.findMany({
        include: { user: true },
        orderBy: { createdAt: "desc" },
        take: 500,
      });
      const nasApp = await db.application.findFirst({
        where: { slug: "nas" },
        select: {
          id: true,
          enabled: true,
          roles: { select: { role: { select: { key: true, label: true } } } },
        },
      });
      const active = accounts.filter((account) => account.status !== "DISABLED");
      return c.json(
        {
          configured: nasConfigured(config),
          automaticSync: config.NAS_SYNC_ENABLED,
          ...links,
          clientId: config.NAS_OIDC_CLIENT_ID,
          app: nasApp
            ? {
                id: nasApp.id,
                enabled: nasApp.enabled,
                clientId: config.NAS_OIDC_CLIENT_ID,
                roles: nasApp.roles.map((row) => row.role),
              }
            : null,
          groups: (["MEMBER", "ADMIN"] as const).map((tier) => ({
            tier,
            groups: [...nasTierGroups[tier]],
            accounts: active.filter((account) => account.tier === tier).length,
          })),
          connector: nasConfigured(config) ? (config.NAS_API_USERNAME ?? null) : null,
          items: accounts.map((account) => ({
            ...accountView(account),
            displayName: account.user.displayName,
            portalUsername: account.user.username,
            userStatus: account.user.status,
          })),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/nas",
      responses: {
        200: json(
          z
            .object({
              configured: z.boolean(),
              ...nasLinksSchema,
              /** The NAS on HsuLab Connect; null when it is not there. */
              connectMachineId: z.uuid().nullable(),
              account: nasAccountSchema.nullable(),
            })
            .openapi("NasStatus"),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const account = await db.nasAccount.findUnique({ where: { userId: auth.user.id } });
      return c.json(
        {
          configured: nasConfigured(config),
          ...links,
          connectMachineId: config.NAS_CONNECT_MACHINE_ID ?? null,
          account: account ? accountView(account) : null,
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/nas/folders",
      responses: { 200: json(nasFoldersSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      // Read on every request, before the cache: a disabled account gets no remembered list.
      const account = await db.nasAccount.findUnique({ where: { userId: auth.user.id } });
      if (!account) return c.json({ error: "not_found" }, 404);
      if (account.status !== "ACTIVE" || auth.user.nasTier !== account.tier)
        return c.json({ error: "nas_account_disabled" }, 403);
      try {
        return c.json({ folders: await readFolders(account) }, 200);
      } catch (error) {
        if (!(error instanceof NasError || error instanceof z.ZodError)) throw error;
        const code = error instanceof NasError ? error.message : "nas_invalid_response";
        if (code === "rate_limited") return c.json({ error: code }, 429);
        return c.json({ error: code }, code === "nas_account_disabled" ? 403 : 503);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/machine-accounts/{machineId}",
      description:
        "The caller's own accounts on a HsuLab Connect machine that Portal manages. Empty for any other machine, known or not, and when the caller has no active account there. `folders` is null when the machine does not answer.",
      request: { params: z.object({ machineId: z.uuid() }) },
      responses: { 200: json(machineAccountsSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const none = { accounts: [] };
      // One provider today: the lab NAS.
      if (c.req.valid("param").machineId.toLowerCase() !== config.NAS_CONNECT_MACHINE_ID)
        return c.json(none, 200);
      const account = await db.nasAccount.findUnique({ where: { userId: auth.user.id } });
      if (account?.status !== "ACTIVE" || auth.user.nasTier !== account.tier)
        return c.json(none, 200);
      let folders: NasFolder[] | null = null;
      try {
        folders = await readFolders(account);
      } catch (error) {
        if (!(error instanceof NasError || error instanceof z.ZodError)) throw error;
        // The NAS answered that this account is switched off or is not the bound one.
        if (["nas_account_disabled", "nas_account_not_owned"].includes(error.message))
          return c.json(none, 200);
      }
      return c.json(
        {
          accounts: [
            {
              service: "smb" as const,
              username: account.username,
              passwordUrl: new URL("/nas", config.PUBLIC_ORIGIN).href,
              folders,
            },
          ],
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/nas/password-strength",
      request: { body: json(nasStrengthInput) },
      responses: { 200: json(nasStrengthSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      // Only people with a NAS account can have passwords scored by the NAS.
      if (
        !auth.user.nasTier ||
        !(await db.nasAccount.count({
          where: { userId: auth.user.id, status: "ACTIVE", tier: auth.user.nasTier },
        }))
      )
        return c.json({ error: "not_found" }, 404);
      if (!(await budget(auth.user.id, strengthChecks)))
        return c.json({ error: "rate_limited" }, 429);
      try {
        const { password } = c.req.valid("json");
        const strength = await withDsm(config, (sid) => passwordStrength(config, sid, password));
        return c.json(
          {
            ...strength,
            acceptable: acceptablePassword(
              password,
              [auth.user.username, auth.user.email, auth.user.displayName],
              strength,
            ),
          },
          200,
        );
      } catch {
        return c.json({ error: "nas_unavailable" }, 503);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/nas/password",
      request: { body: json(nasPasswordChangeSchema) },
      responses: { 200: json(nasAccountSchema), ...errors },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { password, version, vault } = c.req.valid("json");
      // The Passkey assertion that sealed the copy is also the re-check: one prompt, not two.
      const verified = vault ? await verifyVault(auth, NAS_VAULT_PURPOSE, vault) : null;
      if (verified === "prf_output_sent") return c.json({ error: "prf_output_sent" }, 400);
      if (vault && !verified) return c.json({ error: "invalid_credential" }, 400);
      const recent = isRecentlyVerified(auth);
      if (!recent && !verified) return c.json({ error: "recent_login_required" }, 403);
      if (!(await budget(auth.user.id))) return c.json({ error: "rate_limited" }, 429);
      const userId = auth.user.id;
      const result = await db
        .$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-account:${userId}`}, 0))::text`;
            await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
            if (verified) {
              await verified.consume(tx);
              if (!recent) {
                // As 確認是你本人 with a Passkey: renews this session's verification time.
                const now = new Date();
                const renewed = await tx.session.updateMany({
                  where: { id: auth.sessionId, userId, revokedAt: null, expiresAt: { gt: now } },
                  data: { verifiedAt: now },
                });
                if (renewed.count !== 1) return { error: "unauthorized" };
                await tx.auditEvent.create({
                  data: {
                    actorId: userId,
                    action: "auth.reauth",
                    targetType: "session",
                    targetId: auth.sessionId,
                    outcome: "success",
                    detail: { factor: "passkey", purpose: "nas.password" },
                  },
                });
              }
            }
            const owner = await tx.user.findUnique({ where: { id: userId } });
            const account = await tx.nasAccount.findUnique({ where: { userId } });
            if (!account) return { error: "not_found" };
            if (!owner || owner.status !== "ACTIVE" || owner.nasTier !== account.tier)
              return { error: "nas_account_disabled" };
            if (account.version !== version) return { error: "nas_version_conflict" };
            let errorCode: string | null = null;
            try {
              await withDsm(config, (sid) =>
                setNasPassword(config, sid, account, password, [
                  auth.user.username,
                  auth.user.email,
                  auth.user.displayName,
                ]),
              );
            } catch (error) {
              errorCode = error instanceof NasError ? error.message : "nas_invalid_response";
            }
            await tx.auditEvent.create({
              data: {
                actorId: userId,
                action: "nas.password",
                targetType: "user",
                targetId: userId,
                outcome:
                  errorCode === "nas_password_result_unknown"
                    ? "uncertain"
                    : errorCode
                      ? "failed"
                      : "success",
                detail: { errorCode },
              },
            });
            if (errorCode) {
              if (errorCode === "nas_password_result_unknown") {
                // The stored copy may no longer match what DSM has.
                await clearNasVault(tx, userId);
                await tx.nasAccount.update({
                  where: { userId },
                  data: { errorCode, version: { increment: 1 } },
                });
              }
              return { error: errorCode };
            }
            // With `vault`, the new encrypted copy is stored now; otherwise the browser stores
            // one afterwards, if the Passkey supports it.
            await clearNasVault(tx, userId);
            if (verified && vault) {
              const { sealed } = vault;
              await tx.nasPasswordVault.create({
                data: {
                  userId,
                  ciphertext: raw(sealed.ciphertext),
                  iv: raw(sealed.iv),
                  wraps: {
                    create: {
                      passkeyId: verified.passkeyId,
                      prfSalt: raw(sealed.prfSalt),
                      wrappedKey: raw(sealed.wrappedKey),
                      iv: raw(sealed.wrapIv),
                    },
                  },
                },
              });
              await tx.auditEvent.create({
                data: {
                  actorId: userId,
                  action: "nas.password.vault",
                  targetType: "passkey",
                  targetId: verified.passkeyId,
                  outcome: "success",
                },
              });
            }
            return {
              account: await tx.nasAccount.update({
                where: { userId },
                data: { passwordSetAt: new Date(), errorCode: null, version: { increment: 1 } },
              }),
            };
          },
          { timeout: 60000 },
        )
        // A challenge or Passkey counter that moved meanwhile: the assertion was used elsewhere.
        .catch((error: unknown) => {
          if (error instanceof Stale)
            return { error: "invalid_credential" as string, account: undefined };
          throw error;
        });
      if (result.error === "invalid_credential") return c.json({ error: result.error }, 400);
      if (result.error === "unauthorized") return c.json({ error: result.error }, 401);
      if (result.error)
        return c.json(
          { error: result.error },
          result.error === "not_found"
            ? 404
            : result.error === "nas_account_disabled"
              ? 403
              : result.error === "nas_version_conflict"
                ? 409
                : result.error === "nas_password_too_weak"
                  ? 400
                  : 503,
        );
      return c.json(accountView(result.account!), 200);
    },
  );
}
