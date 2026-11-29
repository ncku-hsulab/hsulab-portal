import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { routeHost, routeSuffixes, type Ingress } from "../app-routes/suffixes.ts";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { isActiveSession, sessionCookieName, sessionDigest } from "../../lib/security.ts";
import { accessStateSchema, digestHex, type AccessState } from "../app-routes/gateway-access.ts";
import { canonicalJson, signConfig } from "../app-routes/gateway-config.ts";
import { dispatchableProbes, latestProbeSeq } from "../app-routes/probe.ts";
import { GATEWAY_KEYS_PATH } from "../app-routes/gateway-identity.ts";
import {
  activeIdentityKey,
  publishedIdentityKeys,
  type ActiveIdentityKey,
} from "./identity-keys.ts";

const WAIT_MS = 25_000;
const POLL_MS = 500;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** A small page for browsers, in place of a JSON error. */
function page(title: string, text: string) {
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f5f0;color:#191c18"><main style="max-width:28rem;padding:2rem;text-align:center"><h1 style="font-size:1.4rem">${title}</h1><p style="color:#5b6157">${text}</p></main></body></html>`;
}

/**
 * Who may use each routed app right now, signed for the gateway agent. With `identity` (an agent
 * that signs `X-HsuLab-Identity`) accounts also carry their display name, and the state the
 * sealed signing key; older agents get the original shape, which their strict schema accepts.
 */
export async function buildAccessState(
  db: Db,
  generation: number,
  identity: { key: ActiveIdentityKey | null } | null = null,
): Promise<AccessState> {
  const now = new Date();
  const [sessions, tokens, routes] = await Promise.all([
    db.gatewaySession.findMany({
      where: {
        expiresAt: { gt: now },
        session: { revokedAt: null, expiresAt: { gt: now }, recoveryOnly: false },
        user: { status: "ACTIVE", mfaRecoveryRequired: false },
      },
      select: {
        tokenHash: true,
        userId: true,
        routeId: true,
        expiresAt: true,
        session: { select: { expiresAt: true } },
      },
    }),
    db.accessToken.findMany({
      where: {
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      select: {
        id: true,
        tokenHash: true,
        ownerId: true,
        rateLimit: true,
        expiresAt: true,
        routes: { select: { routeId: true } },
      },
    }),
    db.appRoute.findMany({
      select: {
        id: true,
        access: true,
        application: { select: { roles: { select: { role: { select: { key: true } } } } } },
      },
    }),
  ]);
  const userIds = [
    ...new Set([
      ...sessions.map((row) => row.userId),
      ...tokens.flatMap((row) => (row.ownerId ? [row.ownerId] : [])),
    ]),
  ];
  const users = await db.user.findMany({
    where: { id: { in: userIds }, status: "ACTIVE", mfaRecoveryRequired: false },
    select: {
      id: true,
      username: true,
      email: true,
      displayName: true,
      roles: { select: { role: { select: { key: true } } } },
    },
  });
  return accessStateSchema.parse({
    format: 1,
    generation,
    issuedAt: now.toISOString(),
    sessions: sessions.map((row) => ({
      hash: row.tokenHash,
      user: row.userId,
      route: row.routeId,
      expiresAt: Math.min(row.expiresAt.getTime(), row.session.expiresAt.getTime()),
    })),
    users: users.map((user) => ({
      id: user.id,
      username: user.username,
      email: user.email,
      roles: user.roles.map((row) => row.role.key),
      // Portal has no profile pictures yet, so `picture` is never set.
      ...(identity && { name: user.displayName }),
    })),
    tokens: tokens.map((row) => ({
      id: row.id,
      hash: row.tokenHash,
      owner: row.ownerId,
      routes: row.routes.map((link) => link.routeId),
      rateLimit: row.rateLimit,
      expiresAt: row.expiresAt?.getTime() ?? null,
    })),
    routes: routes.map((route) => ({
      id: route.id,
      roles:
        route.access === "SSO_ROLES" ? route.application.roles.map((row) => row.role.key) : null,
    })),
    ...(identity?.key && { identityKey: identity.key }),
  });
}

async function currentGeneration(db: Db): Promise<number> {
  const row = await db.gatewayAuthState.findUnique({ where: { id: 1 } });
  return Number(row?.generation ?? 0);
}

type Waiter = { resolve: (generation: number) => void; reject: (error: unknown) => void };

/**
 * One reader of the access generation for every waiting agent request in this process. It
 * reads every `pollMs` only while at least one request waits, and stops when none do.
 */
export class GenerationWatcher {
  private readonly waiters = new Set<Waiter>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private reading = false;
  private readonly read: () => Promise<number>;
  private readonly pollMs: number;
  constructor(read: () => Promise<number>, pollMs = POLL_MS) {
    this.read = read;
    this.pollMs = pollMs;
  }
  get waiting(): number {
    return this.waiters.size;
  }
  /** The first generation above `after`, or the latest one seen when time runs out. */
  wait(after: number, timeoutMs: number, signal?: AbortSignal): Promise<number> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return resolve(after);
      let latest = after;
      const finish = (settle: () => void) => {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
        this.waiters.delete(waiter);
        if (!this.waiters.size && this.timer) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        settle();
      };
      const waiter: Waiter = {
        resolve: (generation) => {
          latest = generation;
          if (generation > after) finish(() => resolve(generation));
        },
        reject: (error) => finish(() => reject(error)),
      };
      const timeout = setTimeout(() => finish(() => resolve(latest)), timeoutMs);
      const abort = () => finish(() => resolve(latest));
      signal?.addEventListener("abort", abort, { once: true });
      this.waiters.add(waiter);
      this.schedule();
    });
  }
  /** At most one pending read: a timer, or a read in flight that reschedules itself. */
  private schedule() {
    if (this.timer || this.reading || !this.waiters.size) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.poll();
    }, this.pollMs);
  }
  private async poll() {
    this.reading = true;
    let generation: number | null = null;
    let failure: unknown = null;
    try {
      generation = await this.read();
    } catch (error) {
      failure = error;
    } finally {
      this.reading = false;
    }
    // A settled waiter removes itself; deleting the current entry is safe while iterating.
    for (const waiter of this.waiters)
      if (generation === null) waiter.reject(failure);
      else waiter.resolve(generation);
    this.schedule();
  }
}

const redeemSchema = z
  .object({
    code: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
    state: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
    routeId: z.uuid(),
    host: z.string().max(253),
  })
  .strict();
const usageSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            tokenId: z.uuid(),
            count: z.number().int().positive(),
            lastUsedAt: z.iso.datetime(),
          })
          .strict(),
      )
      .max(5000),
  })
  .strict();

/** Where a route lives and whether `returnTo` is on it; null when it is not. */
export function routeReturnTarget(
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX" | "PUBLIC_ORIGIN">,
  route: { hostnameLabel: string; ingress: Ingress },
  returnTo: string,
): { host: string; target: URL } | null {
  const suffixes = routeSuffixes(config);
  if (!suffixes) return null;
  const devHttp = new URL(config.PUBLIC_ORIGIN).protocol === "http:";
  const host = routeHost(suffixes, route.hostnameLabel, route.ingress);
  try {
    const target = new URL(returnTo);
    const scheme = target.protocol === "https:" || (devHttp && target.protocol === "http:");
    if (!scheme || target.host !== host || target.username || target.password || target.hash)
      return null;
    return { host, target };
  } catch {
    return null;
  }
}

/**
 * Sign-in for routed apps and the gateway agent's access state. Requests to the apps are
 * decided by the agent from memory; Portal is involved only when someone signs in.
 */
export function registerGateway(app: OpenAPIHono, config: Config, db: Db): void {
  const suffixes = routeSuffixes(config);
  const watcher = new GenerationWatcher(() => currentGeneration(db));
  // Probe sequence numbers are watched the same way, only while a probe-aware agent waits.
  const probeWatcher = new GenerationWatcher(() => latestProbeSeq(db));

  function agentAllowed(c: Context): boolean {
    const token = config.GATEWAY_AGENT_TOKEN;
    const header = c.req.header("authorization") ?? "";
    if (!token || !header.startsWith("Bearer ")) return false;
    return timingSafeEqual(
      createHash("sha256").update(header.slice(7)).digest(),
      createHash("sha256").update(token).digest(),
    );
  }

  const onRoute = (route: { hostnameLabel: string; ingress: Ingress }, returnTo: string) =>
    routeReturnTarget(config, route, returnTo);

  app.get("/api/v1/gateway/authorize", async (c) => {
    c.header("Cache-Control", "no-store");
    const routeId = c.req.query("route") ?? "";
    const state = c.req.query("state") ?? "";
    const returnTo = c.req.query("returnTo") ?? "";
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(state) || !z.uuid().safeParse(routeId).success)
      return c.json({ error: "invalid_request" }, 400);
    const route = await db.appRoute.findUnique({
      where: { id: routeId },
      include: { application: { include: { roles: { include: { role: true } } } } },
    });
    const place = route && onRoute(route, returnTo);
    if (!route || !route.enabled || !place) return c.json({ error: "route_not_found" }, 403);
    const token = getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN));
    const session = token
      ? await db.session.findUnique({
          where: { tokenHash: sessionDigest(token) },
          include: { user: { include: { roles: { include: { role: true } } } } },
        })
      : null;
    if (!isActiveSession(session)) {
      const resume = new URL("/api/v1/gateway/authorize", config.PUBLIC_ORIGIN);
      resume.searchParams.set("route", routeId);
      resume.searchParams.set("returnTo", returnTo);
      resume.searchParams.set("state", state);
      return c.redirect(
        `${config.PUBLIC_ORIGIN}/login?returnTo=${encodeURIComponent(resume.href)}`,
        303,
      );
    }
    const roles = new Set(session.user.roles.map((row) => row.role.key));
    if (
      route.access === "SSO_ROLES" &&
      !route.application.roles.some((rule) => roles.has(rule.role.key))
    )
      return c.html(
        page(
          "沒有使用權限",
          `你的帳號目前不能使用「${route.application.name}」，請聯絡實驗室管理員。`,
        ),
        403,
      );
    const code = randomBytes(32).toString("base64url");
    await db.gatewayCode.create({
      data: {
        codeHash: digest(code),
        stateHash: digest(state),
        appId: route.applicationId,
        userId: session.userId,
        sessionId: session.id,
        returnUrl: place.target.href,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    const callback = new URL("/_hsulab/auth/callback", place.target.origin);
    callback.searchParams.set("code", code);
    return c.redirect(callback.href, 303);
  });

  /**
   * Public keys for `X-HsuLab-Identity` (JWKS). Cacheable for five minutes; an app that meets an
   * unknown `kid` fetches it again. Readable cross-origin: these are public keys only.
   */
  app.get(GATEWAY_KEYS_PATH, async (c) => {
    const keys = await publishedIdentityKeys(db);
    c.header("Cache-Control", "public, max-age=300");
    c.header("Access-Control-Allow-Origin", "*");
    c.header("Cross-Origin-Resource-Policy", "cross-origin");
    c.header("Content-Type", "application/jwk-set+json");
    return c.body(JSON.stringify(keys), 200);
  });

  // ── Gateway agent (bearer token only) ──

  /**
   * The signed access state, as soon as it is newer than `after` (waits up to 25 s). 204 means
   * unchanged: the agent keeps its state and waits again. It never proves freshness, so the
   * agent still asks for a newly signed state (`after=-1`) before its copy grows old.
   *
   * An agent that sends `probe=<cursor>` also wakes for reachability probes queued after that
   * cursor: 202 `{probes, cursor}` while the state is unchanged (a newer state always wins).
   */
  app.get("/api/v1/gateway-agent/state", async (c) => {
    if (!agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
    const signingKey = config.GATEWAY_CONFIG_SIGNING_KEY;
    if (!signingKey) return c.json({ error: "gateway_not_configured" }, 503);
    const after = Number(c.req.query("after") ?? -1);
    // Checked (and rotated when due) before the generation is read, so a rotation is served now.
    const identity =
      c.req.query("identity") === "1"
        ? { key: await activeIdentityKey(db, config.GATEWAY_AGENT_TOKEN!) }
        : null;
    const rawCursor = c.req.query("probe");
    const cursor = rawCursor && /^\d{1,15}$/.test(rawCursor) ? Number(rawCursor) : null;
    let generation = await currentGeneration(db);
    let probes: Awaited<ReturnType<typeof dispatchableProbes>> = [];
    if (generation <= after && cursor !== null) {
      // Read the newest sequence first: a probe queued after this read wakes the wait below.
      const newest = await latestProbeSeq(db);
      probes = await dispatchableProbes(db, cursor);
      if (!probes.length) {
        const done = new AbortController();
        const signal = AbortSignal.any([c.req.raw.signal, done.signal]);
        const woke = await Promise.race([
          watcher.wait(after, WAIT_MS, signal).then((value) => ({ generation: value })),
          probeWatcher.wait(newest, WAIT_MS, signal).then(() => ({ generation })),
        ]);
        done.abort();
        generation = Math.max(woke.generation, await currentGeneration(db));
        if (generation <= after) probes = await dispatchableProbes(db, cursor);
      }
    } else if (generation <= after)
      generation = await watcher.wait(after, WAIT_MS, c.req.raw.signal);
    if (generation <= after && probes.length)
      return c.json({ probes, cursor: probes.at(-1)!.seq }, 202);
    if (generation <= after) return c.body(null, 204);
    const body = canonicalJson(await buildAccessState(db, generation, identity));
    return c.json({ generation, body, signature: signConfig(body, signingKey) }, 200);
  });

  /** Exchanges a sign-in code for a gateway session on the agent's behalf. */
  app.post("/api/v1/gateway-agent/redeem", async (c) => {
    if (!agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
    const parsed = redeemSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const input = parsed.data;
    const record = await db.gatewayCode.findUnique({
      where: { codeHash: digest(input.code) },
      include: {
        app: { include: { roles: { include: { role: true } }, appRoute: true } },
        user: { include: { roles: { include: { role: true } } } },
        session: true,
      },
    });
    const route = record?.app.appRoute;
    const roles = record?.user.roles.map((row) => row.role.key) ?? [];
    const now = new Date();
    if (
      !record ||
      !route ||
      route.id !== input.routeId ||
      !route.enabled ||
      !suffixes ||
      routeHost(suffixes, route.hostnameLabel, route.ingress) !== input.host ||
      record.consumedAt ||
      record.expiresAt <= now ||
      digest(input.state) !== record.stateHash ||
      record.user.status !== "ACTIVE" ||
      record.user.mfaRecoveryRequired ||
      !record.session ||
      record.session.userId !== record.userId ||
      record.session.revokedAt ||
      record.session.recoveryOnly ||
      record.session.expiresAt <= now ||
      (route.access === "SSO_ROLES" &&
        !record.app.roles.some((rule) => roles.includes(rule.role.key))) ||
      !onRoute(route, record.returnUrl)
    )
      return c.json({ error: "invalid_code" }, 400);
    const token = randomBytes(32).toString("base64url");
    const created = await db.$transaction(async (tx) => {
      const consumed = await tx.gatewayCode.updateMany({
        where: { codeHash: record.codeHash, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) return null;
      await tx.gatewaySession.deleteMany({
        where: { userId: record.userId, expiresAt: { lte: now } },
      });
      return tx.gatewaySession.create({
        data: {
          tokenHash: digestHex(token),
          userId: record.userId,
          routeId: route.id,
          sessionId: record.session!.id,
          expiresAt: record.session!.expiresAt,
        },
      });
    });
    if (!created) return c.json({ error: "invalid_code" }, 400);
    return c.json(
      {
        token,
        hash: created.tokenHash,
        expiresAt: created.expiresAt.getTime(),
        returnUrl: record.returnUrl,
        user: {
          id: record.user.id,
          username: record.user.username,
          email: record.user.email,
          roles,
          name: record.user.displayName,
        },
      },
      200,
    );
  });

  /** Token usage, counted by the agent and sent once a minute. */
  app.post("/api/v1/gateway-agent/usage", async (c) => {
    if (!agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
    const parsed = usageSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    for (const item of parsed.data.items)
      await db.accessToken.updateMany({
        where: { id: item.tokenId },
        data: { useCount: { increment: item.count }, lastUsedAt: new Date(item.lastUsedAt) },
      });
    return c.json({ ok: true }, 200);
  });
}
