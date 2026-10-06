import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { getCookie, setCookie } from "hono/cookie";
import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { sessionCookieName, sessionDigest } from "../../lib/security.ts";

const COOKIE_SECONDS = 300;

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function cookieNames(secure: boolean): { session: string; state: string } {
  return secure
    ? { session: "__Host-hsulab_gateway", state: "__Host-hsulab_gateway_state" }
    : { session: "hsulab_gateway_dev", state: "hsulab_gateway_state_dev" };
}

function protectedTarget(origin: string, raw: string): URL | null {
  try {
    const target = new URL(raw);
    const base = new URL(origin);
    const prefix = base.pathname.replace(/\/$/, "");
    if (target.origin !== base.origin || target.username || target.password || target.hash)
      return null;
    if (prefix && target.pathname !== prefix && !target.pathname.startsWith(`${prefix}/`))
      return null;
    return target;
  } catch {
    return null;
  }
}

function proxyTarget(
  proto: string | undefined,
  host: string | undefined,
  uri: string | undefined,
): URL | null {
  if (
    !proto ||
    !["http", "https"].includes(proto) ||
    !host ||
    !/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(host) ||
    !uri ||
    !uri.startsWith("/") ||
    uri.startsWith("//") ||
    uri.includes("\\")
  )
    return null;
  try {
    const target = new URL(`${proto}://${host}${uri}`);
    return target.host === host ? target : null;
  } catch {
    return null;
  }
}

export function registerGateway(app: OpenAPIHono, config: Config, db: Db): void {
  const secret = config.FORWARD_AUTH_SECRET;
  const rawKey = config.GATEWAY_TOKEN_KEY;
  if (!secret || !rawKey) throw new Error("Gateway configuration missing");
  const key = Buffer.from(rawKey, "base64");
  if (key.length !== 32) throw new Error("GATEWAY_TOKEN_KEY must decode to 32 bytes");

  app.all("/api/v1/forward-auth", async (c) => {
    const supplied = c.req.header("x-hsulab-proxy-secret") ?? "";
    const left = Buffer.from(secret);
    const right = Buffer.from(supplied);
    if (left.length !== right.length || !timingSafeEqual(left, right))
      return c.json({ error: "forbidden" }, 403);
    const target = proxyTarget(
      c.req.header("x-forwarded-proto"),
      c.req.header("x-forwarded-host"),
      c.req.header("x-forwarded-uri"),
    );
    if (!target) return c.json({ error: "invalid_target" }, 400);
    const candidates = await db.application.findMany({
      where: { enabled: true, type: "FORWARD_AUTH" },
      include: { roles: { include: { role: true } } },
    });
    const matches = candidates
      .filter((candidate) => protectedTarget(candidate.url, target.href))
      .sort((a, b) => new URL(b.url).pathname.length - new URL(a.url).pathname.length);
    const route = matches[0];
    if (
      !route ||
      (matches[1] && new URL(matches[1].url).pathname.length === new URL(route.url).pathname.length)
    )
      return c.json({ error: "route_not_found" }, 403);
    const secure = target.protocol === "https:";
    const names = cookieNames(secure);
    const token = getCookie(c, names.session);
    if (token) {
      let payload: JWTPayload | null = null;
      try {
        payload = (
          await jwtVerify(token, key, {
            issuer: config.PUBLIC_ORIGIN,
            audience: route.id,
            algorithms: ["HS256"],
          })
        ).payload;
      } catch {
        /* Expired, invalid, or wrong-audience tokens are treated as unauthenticated. */
      }
      if (
        payload?.app_id === route.id &&
        typeof payload.sub === "string" &&
        typeof payload.sid === "string"
      ) {
        // ponytail: one local DB read per request; add a bounded invalidation cache only if measured load requires it.
        const session = await db.session.findUnique({
          where: { id: payload.sid },
          include: { user: { include: { roles: { include: { role: true } } } } },
        });
        if (
          session &&
          session.userId === payload.sub &&
          !session.revokedAt &&
          session.expiresAt > new Date() &&
          session.user.status === "ACTIVE"
        ) {
          const roles = new Set(session.user.roles.map((row) => row.role.key));
          if (!route.anyAccount && !route.roles.some((rule) => roles.has(rule.role.key)))
            return c.json({ error: "forbidden" }, 403);
          c.header("x-auth-request-user", payload.sub);
          return c.body(null, 200);
        }
      }
    }
    const method = c.req.header("x-forwarded-method")?.toUpperCase();
    if (method !== "GET" || !c.req.header("accept")?.includes("text/html"))
      return c.json({ error: "unauthorized" }, 401);
    const state = randomBytes(32).toString("base64url");
    setCookie(c, names.state, state, {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge: 600,
    });
    const authorize = new URL("/api/v1/gateway/authorize", config.PUBLIC_ORIGIN);
    authorize.searchParams.set("app", route.slug);
    authorize.searchParams.set("returnTo", target.href);
    authorize.searchParams.set("state", state);
    return c.redirect(authorize.href, 302);
  });

  app.get("/api/v1/gateway/authorize", async (c) => {
    const slug = c.req.query("app") ?? "";
    const state = c.req.query("state") ?? "";
    const returnTo = c.req.query("returnTo") ?? "";
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(state)) return c.json({ error: "invalid_state" }, 400);
    const route = await db.application.findUnique({
      where: { slug },
      include: { roles: { include: { role: true } } },
    });
    if (
      !route ||
      !route.enabled ||
      route.type !== "FORWARD_AUTH" ||
      !protectedTarget(route.url, returnTo)
    )
      return c.json({ error: "route_not_found" }, 403);
    const token = getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN));
    const session = token
      ? await db.session.findUnique({
          where: { tokenHash: sessionDigest(token) },
          include: { user: { include: { roles: { include: { role: true } } } } },
        })
      : null;
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== "ACTIVE"
    ) {
      const resume = new URL("/api/v1/gateway/authorize", config.PUBLIC_ORIGIN);
      resume.searchParams.set("app", slug);
      resume.searchParams.set("returnTo", returnTo);
      resume.searchParams.set("state", state);
      return c.redirect(
        `${config.PUBLIC_ORIGIN}/login?returnTo=${encodeURIComponent(resume.href)}`,
        303,
      );
    }
    const roles = new Set(session.user.roles.map((row) => row.role.key));
    if (!route.anyAccount && !route.roles.some((rule) => roles.has(rule.role.key)))
      return c.json({ error: "forbidden" }, 403);
    const code = randomBytes(32).toString("base64url");
    await db.gatewayCode.create({
      data: {
        codeHash: digest(code),
        stateHash: digest(state),
        appId: route.id,
        userId: session.userId,
        sessionId: session.id,
        returnUrl: returnTo,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const callback = new URL("/_hsulab/auth/callback", route.url);
    callback.searchParams.set("code", code);
    return c.redirect(callback.href, 303);
  });

  app.get("/_hsulab/auth/callback", async (c) => {
    c.header("Cache-Control", "no-store");
    const code = c.req.query("code") ?? "";
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(code)) return c.json({ error: "invalid_code" }, 400);
    const record = await db.gatewayCode.findUnique({
      where: { codeHash: digest(code) },
      include: {
        app: { include: { roles: { include: { role: true } } } },
        user: { include: { roles: { include: { role: true } } } },
        session: true,
      },
    });
    const currentRoles = new Set(record?.user.roles.map((row) => row.role.key));
    if (
      !record ||
      record.consumedAt ||
      record.expiresAt <= new Date() ||
      !record.app.enabled ||
      record.user.status !== "ACTIVE" ||
      !record.session ||
      record.session.userId !== record.userId ||
      record.session.revokedAt ||
      record.session.expiresAt <= new Date() ||
      (!record.app.anyAccount && !record.app.roles.some((rule) => currentRoles.has(rule.role.key)))
    )
      return c.json({ error: "invalid_code" }, 400);
    const appOrigin = new URL(record.app.url);
    if (
      c.req.header("host") !== appOrigin.host ||
      !protectedTarget(record.app.url, record.returnUrl)
    )
      return c.json({ error: "invalid_host" }, 403);
    const secure = appOrigin.protocol === "https:";
    const names = cookieNames(secure);
    const state = getCookie(c, names.state);
    if (!state || digest(state) !== record.stateHash)
      return c.json({ error: "invalid_state" }, 403);
    const consumed = await db.gatewayCode.updateMany({
      where: { codeHash: record.codeHash, consumedAt: null, expiresAt: { gt: new Date() } },
      data: { consumedAt: new Date() },
    });
    if (consumed.count !== 1) return c.json({ error: "invalid_code" }, 400);
    const expiresAt = Math.min(
      Date.now() + COOKIE_SECONDS * 1000,
      record.session.expiresAt.getTime(),
    );
    const maxAge = Math.floor((expiresAt - Date.now()) / 1000);
    if (maxAge <= 0) return c.json({ error: "invalid_code" }, 400);
    const jwt = await new SignJWT({ app_id: record.appId, sid: record.sessionId })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(config.PUBLIC_ORIGIN)
      .setAudience(record.appId)
      .setSubject(record.userId)
      .setIssuedAt()
      .setExpirationTime(Math.floor(expiresAt / 1000))
      .sign(key);
    setCookie(c, names.session, jwt, {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge,
    });
    setCookie(c, names.state, "", {
      path: "/",
      httpOnly: true,
      secure,
      sameSite: "Lax",
      maxAge: 0,
    });
    c.header("referrer-policy", "no-referrer");
    return c.redirect(record.returnUrl, 303);
  });
}
