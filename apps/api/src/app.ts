import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { isTransactionWriteConflict, type Db } from "./db.ts";
import type { Config } from "./config.ts";
import type { Mailer } from "./mail.ts";
import {
  adminAppSchema,
  appSchema,
  auditSchema,
  createAppSchema,
  createUserSchema,
  errorSchema,
  okSchema,
  passkeySchema,
  sessionSchema,
  startEmailSchema,
  updateUserSchema,
  userPageSchema,
  userSchema,
  verifyEmailSchema,
} from "./contracts.ts";
import {
  codeDigest,
  equalHex,
  hasAdminRole,
  normalizedIdentity,
  randomCode,
  removesActiveAdmin,
  sessionCookieName,
  sessionDigest,
  sessionToken,
  SESSION_SECONDS,
} from "./security.ts";
import { registerGateway } from "./gateway.ts";
import { finalizePasskeyLogin, finalizePasskeyRegistration } from "./passkey-flow.ts";
import { registerRoutePlanner } from "./route-planner.ts";
import { Prisma } from "./generated/prisma/client.ts";

type Dependencies = { db: Db; config: Config; mailer: Mailer };
type Authenticated = {
  user: NonNullable<Awaited<ReturnType<Db["user"]["findUnique"]>>>;
  roles: string[];
  sessionId: string;
  method: string;
  verifiedAt: Date;
};

const json = <T extends z.ZodTypeAny>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});

export function createApp({ db, config, mailer }: Dependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  const origin = new URL(config.PUBLIC_ORIGIN).origin;
  app.use("*", secureHeaders());
  app.use(
    "/api/v1/*",
    bodyLimit({ maxSize: 16_384, onError: (c) => c.json({ error: "body_too_large" }, 413) }),
  );
  app.use("/api/v1/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      const requestOrigin = c.req.header("origin");
      if (c.req.path !== "/api/v1/forward-auth" && requestOrigin !== origin)
        return c.json({ error: "invalid_origin" }, 403);
    }
    await next();
  });

  async function authenticate(token: string | undefined): Promise<Authenticated | null> {
    if (!token) return null;
    const session = await db.session.findUnique({
      where: { tokenHash: sessionDigest(token) },
      include: { user: { include: { roles: { include: { role: true } } } } },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== "ACTIVE"
    )
      return null;
    return {
      user: session.user,
      roles: session.user.roles.map((row) => row.role.key),
      sessionId: session.id,
      method: session.authMethod,
      verifiedAt: session.verifiedAt,
    };
  }

  function clearSessionCookie(c: Context) {
    setCookie(c, sessionCookieName(config.PUBLIC_ORIGIN), "", {
      path: "/",
      httpOnly: true,
      secure: origin.startsWith("https:"),
      sameSite: "Lax",
      maxAge: 0,
    });
  }

  app.openapi(
    createRoute({ method: "get", path: "/health", responses: { 200: json(okSchema) } }),
    (c) => c.json({ ok: true as const }),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/email/start",
      request: { body: json(startEmailSchema) },
      responses: { 200: json(okSchema), 400: json(errorSchema) },
    }),
    async (c) => {
      const identity = normalizedIdentity(c.req.valid("json").identity);
      const user = await db.user.findFirst({
        where: { OR: [{ username: identity }, { email: identity }], status: { not: "DISABLED" } },
      });
      if (!user) return c.json({ ok: true as const }, 200);
      const now = new Date();
      let challenge: { id: string; code: string } | null;
      try {
        challenge = await db.$transaction(
          async (tx) => {
            const recent = await tx.emailChallenge.findFirst({
              where: { userId: user.id },
              orderBy: { createdAt: "desc" },
            });
            if (recent && now.getTime() - recent.createdAt.getTime() < 60_000) return null;
            const dailyCount = await tx.emailChallenge.count({
              where: { userId: user.id, createdAt: { gt: new Date(now.getTime() - 86_400_000) } },
            });
            if (dailyCount >= 10) return null;
            const id = crypto.randomUUID();
            const code = randomCode();
            await tx.emailChallenge.create({
              data: {
                id,
                userId: user.id,
                codeHash: codeDigest(config.OTP_SECRET, id, code),
                expiresAt: new Date(now.getTime() + 600_000),
              },
            });
            return { id, code };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ ok: true as const }, 200);
        throw error;
      }
      if (!challenge) return c.json({ ok: true as const }, 200);
      try {
        await mailer.sendCode(user.email, challenge.code);
      } catch {
        try {
          await db.$transaction([
            db.emailChallenge.delete({ where: { id: challenge.id } }),
            db.auditEvent.create({
              data: {
                actorId: user.id,
                action: "auth.email.send",
                targetType: "user",
                targetId: user.id,
                outcome: "failure",
              },
            }),
          ]);
        } catch {
          process.stderr.write("Portal email delivery failure could not be audited.\n");
        }
        return c.json({ ok: true as const }, 200);
      }
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/email/verify",
      request: { body: json(verifyEmailSchema) },
      responses: { 200: json(userSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const { identity, code } = c.req.valid("json");
      const normalized = normalizedIdentity(identity);
      const user = await db.user.findFirst({
        where: {
          OR: [{ username: normalized }, { email: normalized }],
          status: { not: "DISABLED" },
        },
      });
      if (!user) return c.json({ error: "invalid_code" }, 401);
      const challenge = await db.emailChallenge.findFirst({
        where: { userId: user.id, consumedAt: null },
        orderBy: { createdAt: "desc" },
      });
      if (!challenge || challenge.expiresAt <= new Date() || challenge.attempts >= 5)
        return c.json({ error: "invalid_code" }, 401);
      const attempt = await db.emailChallenge.updateMany({
        where: {
          id: challenge.id,
          consumedAt: null,
          attempts: { lt: 5 },
          expiresAt: { gt: new Date() },
        },
        data: { attempts: { increment: 1 } },
      });
      if (
        attempt.count !== 1 ||
        !equalHex(challenge.codeHash, codeDigest(config.OTP_SECRET, challenge.id, code))
      )
        return c.json({ error: "invalid_code" }, 401);
      const token = sessionToken();
      const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000);
      let updated;
      try {
        updated = await db.$transaction(async (tx) => {
          const consumed = await tx.emailChallenge.updateMany({
            where: { id: challenge.id, consumedAt: null, expiresAt: { gt: new Date() } },
            data: { consumedAt: new Date() },
          });
          if (consumed.count !== 1) return null;
          const updatedUser = await tx.user.update({
            where: { id: user.id, status: { not: "DISABLED" } },
            data: { status: "ACTIVE", emailVerifiedAt: new Date() },
            include: { roles: { include: { role: true } } },
          });
          await tx.session.create({
            data: {
              userId: user.id,
              tokenHash: sessionDigest(token),
              authMethod: "EMAIL",
              expiresAt,
            },
          });
          await tx.auditEvent.create({
            data: {
              actorId: user.id,
              action: "auth.email",
              targetType: "user",
              targetId: user.id,
              outcome: "success",
            },
          });
          return updatedUser;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025")
          return c.json({ error: "invalid_code" }, 401);
        throw error;
      }
      if (!updated) return c.json({ error: "invalid_code" }, 401);
      setCookie(c, sessionCookieName(config.PUBLIC_ORIGIN), token, {
        path: "/",
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "Lax",
        maxAge: SESSION_SECONDS,
      });
      return c.json(
        {
          id: updated.id,
          username: updated.username,
          email: updated.email,
          displayName: updated.displayName,
          status: updated.status,
          roles: updated.roles.map((row) => row.role.key),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/users/{id}",
      request: { params: z.object({ id: z.uuid() }), body: json(updateUserSchema) },
      responses: {
        200: json(userSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const id = c.req.valid("param").id;
      const input = c.req.valid("json");
      try {
        const result = await db.$transaction(
          async (tx) => {
            const current = await tx.user.findUnique({
              where: { id },
              include: { roles: { include: { role: true } } },
            });
            if (!current) return { kind: "not_found" as const };
            if (input.status === "ACTIVE" && !current.emailVerifiedAt)
              return { kind: "email_unverified" as const };
            const oldRoles = current.roles.map((row) => row.role.key);
            if (removesActiveAdmin(current.status, oldRoles, input.status, input.roles)) {
              const activeAdmins = await tx.user.count({
                where: { status: "ACTIVE", roles: { some: { role: { key: "admin" } } } },
              });
              if (activeAdmins <= 1) return { kind: "last_admin" as const };
            }
            const updated = await tx.user.update({
              where: { id },
              data: {
                ...(input.status ? { status: input.status } : {}),
                ...(input.roles
                  ? {
                      roles: {
                        deleteMany: {},
                        create: input.roles.map((key) => ({ role: { connect: { key } } })),
                      },
                    }
                  : {}),
              },
              include: { roles: { include: { role: true } } },
            });
            await tx.session.updateMany({
              where: { userId: id, revokedAt: null },
              data: { revokedAt: new Date() },
            });
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: "user.update",
                targetType: "user",
                targetId: id,
                outcome: "success",
                detail: {
                  oldStatus: current.status,
                  newStatus: updated.status,
                  oldRoles,
                  newRoles: updated.roles.map((row) => row.role.key),
                },
              },
            });
            return { kind: "updated" as const, user: updated };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        if (result.kind === "not_found") return c.json({ error: "not_found" }, 404);
        if (result.kind === "email_unverified") return c.json({ error: "email_unverified" }, 400);
        if (result.kind === "last_admin") return c.json({ error: "last_admin" }, 409);
        const user = result.user;
        return c.json(
          {
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            roles: user.roles.map((row) => row.role.key),
          },
          200,
        );
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ error: "concurrent_change" }, 409);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me",
      responses: { 200: json(userSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      return c.json(
        {
          id: auth.user.id,
          username: auth.user.username,
          email: auth.user.email,
          displayName: auth.user.displayName,
          status: auth.user.status,
          roles: auth.roles,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/logout",
      responses: { 200: json(okSchema) },
    }),
    async (c) => {
      const token = getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN));
      if (token)
        await db.session.updateMany({
          where: { tokenHash: sessionDigest(token), revokedAt: null },
          data: { revokedAt: new Date() },
        });
      clearSessionCookie(c);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/sessions",
      responses: { 200: json(z.array(sessionSchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const sessions = await db.session.findMany({
        where: { userId: auth.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        select: { id: true, authMethod: true, createdAt: true, expiresAt: true },
      });
      return c.json(
        sessions.map((session) => ({
          id: session.id,
          authMethod: session.authMethod,
          createdAt: session.createdAt.toISOString(),
          expiresAt: session.expiresAt.toISOString(),
          current: session.id === auth.sessionId,
        })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sessions/revoke-all",
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      await db.$transaction(async (tx) => {
        await tx.session.updateMany({
          where: { userId: auth.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
          data: { revokedAt: new Date() },
        });
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "session.revoke_all",
            targetType: "user",
            targetId: auth.user.id,
            outcome: "success",
          },
        });
      });
      clearSessionCookie(c);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/sessions/{id}/revoke",
      request: { params: z.object({ id: z.uuid() }) },
      responses: { 200: json(okSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const id = c.req.valid("param").id;
      const revoked = await db.$transaction(async (tx) => {
        const changed = await tx.session.updateMany({
          where: { id, userId: auth.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
          data: { revokedAt: new Date() },
        });
        if (changed.count !== 1) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "session.revoke",
            targetType: "session",
            targetId: id,
            outcome: "success",
          },
        });
        return true;
      });
      if (!revoked) return c.json({ error: "not_found" }, 404);
      if (id === auth.sessionId) clearSessionCookie(c);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps",
      responses: { 200: json(z.array(appSchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const apps = await db.application.findMany({
        where: {
          enabled: true,
          listed: true,
          roles: { some: { role: { key: { in: auth.roles } } } },
        },
        orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      });
      return c.json(
        apps.map(({ id, slug, name, description, category, type, url }) => ({
          id,
          slug,
          name,
          description,
          category,
          type,
          url,
        })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users",
      request: {
        query: z.object({
          query: z.string().trim().max(100).optional(),
          before: z.uuid().optional(),
        }),
      },
      responses: {
        200: json(userPageSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { query, before } = c.req.valid("query");
      if (before && !(await db.user.findUnique({ where: { id: before }, select: { id: true } })))
        return c.json({ error: "invalid_cursor" }, 400);
      const users = await db.user.findMany({
        ...(query
          ? {
              where: {
                OR: [
                  { displayName: { contains: query, mode: "insensitive" } },
                  { username: { contains: query, mode: "insensitive" } },
                  { email: { contains: query, mode: "insensitive" } },
                ],
              },
            }
          : {}),
        include: { roles: { include: { role: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 51,
        ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      });
      return c.json(
        {
          items: users.slice(0, 50).map((user) => ({
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            roles: user.roles.map((row) => row.role.key),
          })),
          nextCursor: users.length > 50 ? users[49]!.id : null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users",
      request: { body: json(createUserSchema) },
      responses: {
        201: json(userSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const input = c.req.valid("json");
      const username = normalizedIdentity(input.username);
      const email = normalizedIdentity(input.email);
      let created;
      try {
        created = await db.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              username,
              email,
              displayName: input.displayName,
              roles: { create: input.roles.map((key) => ({ role: { connect: { key } } })) },
            },
            include: { roles: { include: { role: true } } },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "user.create",
              targetType: "user",
              targetId: user.id,
              outcome: "success",
              detail: { roles: input.roles },
            },
          });
          return user;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "identity_exists" }, 409);
        throw error;
      }
      return c.json(
        {
          id: created.id,
          username: created.username,
          email: created.email,
          displayName: created.displayName,
          status: created.status,
          roles: created.roles.map((row) => row.role.key),
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/audit",
      request: { query: z.object({ before: z.uuid().optional() }) },
      responses: {
        200: json(z.array(auditSchema)),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { before } = c.req.valid("query");
      if (
        before &&
        !(await db.auditEvent.findUnique({ where: { id: before }, select: { id: true } }))
      )
        return c.json({ error: "invalid_cursor" }, 400);
      const rows = await db.auditEvent.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 51,
        ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      });
      const actors = await db.user.findMany({
        where: { id: { in: rows.flatMap((event) => (event.actorId ? [event.actorId] : [])) } },
        select: { id: true, displayName: true },
      });
      const actorNames = new Map(actors.map((actor) => [actor.id, actor.displayName]));
      return c.json(
        rows.map((event) => ({
          id: event.id,
          actorId: event.actorId,
          actorName: event.actorId ? (actorNames.get(event.actorId) ?? null) : null,
          action: event.action,
          targetType: event.targetType,
          targetId: event.targetId,
          outcome: event.outcome,
          createdAt: event.createdAt.toISOString(),
        })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps",
      request: { body: json(createAppSchema) },
      responses: {
        201: json(appSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const input = c.req.valid("json");
      const parsedUrl = new URL(input.url);
      if (
        !["https:", "http:"].includes(parsedUrl.protocol) ||
        (parsedUrl.protocol === "http:" &&
          !["127.0.0.1", "localhost"].includes(parsedUrl.hostname)) ||
        parsedUrl.username ||
        parsedUrl.password ||
        parsedUrl.search ||
        parsedUrl.hash
      )
        return c.json({ error: "invalid_application_url" }, 400);
      if ((input.type === "OIDC") !== Boolean(input.oidcClientId))
        return c.json({ error: "oidc_client_required_or_unexpected" }, 400);
      let createdApp;
      try {
        createdApp = await db.$transaction(async (tx) => {
          const created = await tx.application.create({
            data: {
              slug: input.slug,
              name: input.name,
              description: input.description,
              category: input.category,
              type: input.type,
              url: input.url,
              oidcClientId: input.oidcClientId ?? null,
              roles: { create: input.roles.map((key) => ({ role: { connect: { key } } })) },
            },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "application.create",
              targetType: "application",
              targetId: created.id,
              outcome: "success",
            },
          });
          return created;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "application_exists" }, 409);
        throw error;
      }
      return c.json(
        {
          id: createdApp.id,
          slug: createdApp.slug,
          name: createdApp.name,
          description: createdApp.description,
          category: createdApp.category,
          type: createdApp.type,
          url: createdApp.url,
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/apps",
      responses: {
        200: json(z.array(adminAppSchema)),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const apps = await db.application.findMany({
        orderBy: [{ category: "asc" }, { name: "asc" }],
      });
      return c.json(
        apps.map(
          ({
            id,
            slug,
            name,
            description,
            category,
            type,
            url,
            enabled,
            listed,
            oidcClientId,
          }) => ({
            id,
            slug,
            name,
            description,
            category,
            type,
            url,
            enabled,
            listed,
            oidcClientId,
          }),
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/enable",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const record = await db.application.findUnique({ where: { id: c.req.valid("param").id } });
      if (!record) return c.json({ error: "not_found" }, 404);
      if (record.type === "OIDC") {
        const clients: unknown = config.OIDC_CLIENTS_JSON
          ? JSON.parse(config.OIDC_CLIENTS_JSON)
          : null;
        const parsed = z.array(z.object({ client_id: z.string() })).safeParse(clients);
        if (
          !parsed.success ||
          !parsed.data.some((client) => client.client_id === record.oidcClientId)
        )
          return c.json({ error: "oidc_client_not_configured" }, 400);
      } else if (record.type === "SAML") {
        const providers: unknown = config.SAML_SP_JSON ? JSON.parse(config.SAML_SP_JSON) : null;
        const parsed = z.array(z.object({ slug: z.string() })).safeParse(providers);
        if (
          !config.SAML_ISSUER ||
          !parsed.success ||
          !parsed.data.some((provider) => provider.slug === record.slug)
        )
          return c.json({ error: "saml_sp_not_configured" }, 400);
      } else if (record.type === "FORWARD_AUTH") {
        if (!config.FORWARD_AUTH_SECRET || !config.GATEWAY_TOKEN_KEY)
          return c.json({ error: "gateway_not_configured" }, 400);
      } else if (record.type !== "BOOKMARK")
        return c.json({ error: "protocol_not_configured" }, 400);
      await db.$transaction(async (tx) => {
        await tx.application.update({ where: { id: record.id }, data: { enabled: true } });
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.enable",
            targetType: "application",
            targetId: record.id,
            outcome: "success",
          },
        });
      });
      return c.json({ ok: true as const }, 200);
    },
  );

  const rpID = new URL(config.PUBLIC_ORIGIN).hostname;
  const optionsSchema = z.object({
    challengeId: z.uuid(),
    options: z.object({ challenge: z.string() }),
  });
  const passkeyResponseSchema = z.object({
    challengeId: z.uuid(),
    credential: z
      .object({
        id: z.string().min(1).max(4096),
        rawId: z.string().min(1).max(4096),
        type: z.literal("public-key"),
        response: z
          .object({
            clientDataJSON: z.string(),
            attestationObject: z.string().optional(),
            authenticatorData: z.string().optional(),
            signature: z.string().optional(),
            transports: z.array(z.string()).optional(),
          })
          .passthrough(),
        clientExtensionResults: z.record(z.string(), z.unknown()),
      })
      .passthrough(),
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/passkeys",
      responses: { 200: json(z.array(passkeySchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const credentials = await db.passkeyCredential.findMany({
        where: { userId: auth.user.id },
        orderBy: { createdAt: "desc" },
        select: { id: true, deviceType: true, backedUp: true, createdAt: true, lastUsedAt: true },
      });
      return c.json(
        credentials.map((credential) => ({
          ...credential,
          createdAt: credential.createdAt.toISOString(),
          lastUsedAt: credential.lastUsedAt?.toISOString() ?? null,
        })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/{id}/revoke",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      const removed = await db.$transaction(async (tx) => {
        const result = await tx.passkeyCredential.deleteMany({
          where: { id, userId: auth.user.id },
        });
        if (result.count !== 1) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "passkey.revoke",
            targetType: "passkey",
            targetId: id,
            outcome: "success",
          },
        });
        return true;
      });
      return removed ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/options",
      responses: { 200: json(optionsSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (Date.now() - auth.verifiedAt.getTime() > 300_000)
        return c.json({ error: "recent_login_required" }, 403);
      const credentials = await db.passkeyCredential.findMany({ where: { userId: auth.user.id } });
      const options = await generateRegistrationOptions({
        rpName: "HsuLab",
        rpID,
        userName: auth.user.username,
        userDisplayName: auth.user.displayName,
        userID: Buffer.from(auth.user.id),
        attestationType: "none",
        timeout: 60_000,
        authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
        excludeCredentials: credentials.map((credential) => ({
          id: credential.credentialId,
          transports: credential.transports,
        })),
      });
      const challenge = await db.passkeyChallenge.create({
        data: {
          userId: auth.user.id,
          purpose: "REGISTER",
          challenge: options.challenge,
          expiresAt: new Date(Date.now() + 120_000),
        },
      });
      return c.json({ challengeId: challenge.id, options }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/passkeys/verify",
      request: { body: json(passkeyResponseSchema) },
      responses: { 200: json(okSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          userId: auth.user.id,
          purpose: "REGISTER",
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (!challenge) return c.json({ error: "invalid_challenge" }, 400);
      let verification;
      try {
        if (!input.credential.response.attestationObject)
          return c.json({ error: "invalid_credential" }, 400);
        verification = await verifyRegistrationResponse({
          response: input.credential as unknown as RegistrationResponseJSON,
          expectedChallenge: challenge.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
        });
      } catch {
        return c.json({ error: "invalid_credential" }, 400);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 400);
      const info = verification.registrationInfo;
      const saved = await finalizePasskeyRegistration(db, {
        challengeId: challenge.id,
        sessionId: auth.sessionId,
        userId: auth.user.id,
        credential: {
          id: info.credential.id,
          publicKey: new Uint8Array(info.credential.publicKey),
          counter: info.credential.counter,
          transports: input.credential.response.transports ?? [],
          deviceType: info.credentialDeviceType,
          backedUp: info.credentialBackedUp,
        },
      });
      if (!saved) return c.json({ error: "invalid_challenge" }, 400);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/passkey/options",
      responses: { 200: json(optionsSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      try {
        const issued = await db.$transaction(
          async (tx) => {
            const count = await tx.passkeyChallenge.count({
              where: { purpose: "AUTHENTICATE", createdAt: { gt: new Date(Date.now() - 60_000) } },
            });
            if (count >= 1000) return null;
            const options = await generateAuthenticationOptions({
              rpID,
              userVerification: "required",
              timeout: 60_000,
            });
            const challenge = await tx.passkeyChallenge.create({
              data: {
                purpose: "AUTHENTICATE",
                challenge: options.challenge,
                expiresAt: new Date(Date.now() + 120_000),
              },
            });
            return { challengeId: challenge.id, options };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        return issued ? c.json(issued, 200) : c.json({ error: "rate_limited" }, 429);
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ error: "rate_limited" }, 429);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/passkey/verify",
      request: { body: json(passkeyResponseSchema) },
      responses: { 200: json(userSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const input = c.req.valid("json");
      const challenge = await db.passkeyChallenge.findFirst({
        where: {
          id: input.challengeId,
          purpose: "AUTHENTICATE",
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      const credential = await db.passkeyCredential.findUnique({
        where: { credentialId: input.credential.id },
        include: { user: { include: { roles: { include: { role: true } } } } },
      });
      if (!challenge || !credential || credential.user.status !== "ACTIVE")
        return c.json({ error: "invalid_credential" }, 401);
      let verification;
      try {
        verification = await verifyAuthenticationResponse({
          response: input.credential as unknown as AuthenticationResponseJSON,
          expectedChallenge: challenge.challenge,
          expectedOrigin: origin,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: {
            id: credential.credentialId,
            publicKey: new Uint8Array(credential.publicKey),
            counter: credential.counter,
            transports: credential.transports,
          },
        });
      } catch {
        return c.json({ error: "invalid_credential" }, 401);
      }
      if (!verification.verified) return c.json({ error: "invalid_credential" }, 401);
      const token = sessionToken();
      const saved = await finalizePasskeyLogin(db, {
        challengeId: challenge.id,
        credentialId: credential.id,
        userId: credential.userId,
        oldCounter: credential.counter,
        newCounter: verification.authenticationInfo.newCounter,
        tokenHash: sessionDigest(token),
        expiresAt: new Date(Date.now() + SESSION_SECONDS * 1000),
      });
      if (!saved) return c.json({ error: "invalid_credential" }, 401);
      setCookie(c, sessionCookieName(config.PUBLIC_ORIGIN), token, {
        path: "/",
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "Lax",
        maxAge: SESSION_SECONDS,
      });
      const user = credential.user;
      return c.json(
        {
          id: user.id,
          username: user.username,
          email: user.email,
          displayName: user.displayName,
          status: user.status,
          roles: user.roles.map((row) => row.role.key),
        },
        200,
      );
    },
  );

  registerRoutePlanner(app, db, config.PUBLIC_ORIGIN, authenticate);
  app.doc("/api/openapi.json", {
    openapi: "3.1.0",
    info: { title: "HsuLab Portal API", version: "1.0.0" },
  });
  if (config.FORWARD_AUTH_SECRET && config.GATEWAY_TOKEN_KEY) registerGateway(app, config, db);
  app.onError(
    () =>
      new Response(JSON.stringify({ error: "internal_error" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
  );
  return app;
}
