import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { routeHost, routeSuffixes, type Ingress } from "../app-routes/suffixes.ts";
import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { isActiveSession, sessionCookieName, sessionDigest } from "../../lib/security.ts";
import { digestHex } from "../app-routes/gateway-access.ts";
import { dispatchableProbes, latestProbeSeq } from "../app-routes/probe.ts";
import { GATEWAY_KEYS_PATH } from "../app-routes/gateway-identity.ts";
import { activeIdentityKey, publishedIdentityKeys } from "./identity-keys.ts";
import { createAccessStreams, currentGeneration } from "./access-state.ts";
import { registerAgentStream } from "./agent-stream.ts";
import { GenerationWatcher } from "./signed-stream.ts";

export const WAIT_MS = 25_000;

/** External people's app sessions (gateway access v2, phase 3); a no-op until they exist. */
let revokeGuestSessions = async (_db: Db, _hashes: string[]): Promise<void> => {};
export function setGuestSessionRevoker(revoke: (db: Db, hashes: string[]) => Promise<void>) {
  revokeGuestSessions = revoke;
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

/** A small page for browsers, in place of a JSON error. */
function page(title: string, text: string) {
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f5f0;color:#191c18"><main style="max-width:28rem;padding:2rem;text-align:center"><h1 style="font-size:1.4rem">${title}</h1><p style="color:#5b6157">${text}</p></main></body></html>`;
}

const redeemSchema = z
  .object({
    code: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
    state: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
    routeId: z.uuid(),
    host: z.string().max(253),
  })
  .strict();
const revokeSchema = z
  .object({
    hashes: z
      .array(z.string().regex(/^[0-9a-f]{64}$/))
      .min(1)
      .max(500),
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
  // One build per generation in this process, shared by every waiting agent.
  const streams =
    config.GATEWAY_CONFIG_SIGNING_KEY && config.GATEWAY_AGENT_TOKEN
      ? createAccessStreams(db, config.GATEWAY_CONFIG_SIGNING_KEY, config.GATEWAY_AGENT_TOKEN)
      : null;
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
    // `prompt=none` (the app's silent sign-in): never a page; back without identity instead.
    const silent = c.req.query("prompt") === "none";
    const notSignedIn = () => {
      const back = new URL(place.target);
      back.searchParams.set("hsulab_login", "none");
      return c.redirect(back.href, 303);
    };
    const token = getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN));
    const session = token
      ? await db.session.findUnique({
          where: { tokenHash: sessionDigest(token) },
          include: { user: { include: { roles: { include: { role: true } } } } },
        })
      : null;
    if (!isActiveSession(session)) {
      if (silent || !route.membersEnabled) return notSignedIn();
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
      !route.membersEnabled ||
      (route.memberRolesOnly && !route.application.roles.some((rule) => roles.has(rule.role.key)))
    ) {
      if (silent) return notSignedIn();
      return c.html(
        page(
          "沒有使用權限",
          `你的帳號目前不能使用「${route.application.name}」，請聯絡實驗室管理員。`,
        ),
        403,
      );
    }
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
   * Deprecated, kept for one release (agents of the previous release; current agents follow
   * `/stream`). The signed access state, as soon as it is newer than `after` (waits up to 25 s).
   * 204 means unchanged: the agent keeps its state and waits again. It never proves freshness,
   * so the agent still asks for a newly signed state (`after=-1`) before its copy grows old.
   *
   * An agent that sends `probe=<cursor>` also wakes for reachability probes queued after that
   * cursor: 202 `{probes, cursor}` while the state is unchanged (a newer state always wins).
   */
  app.get("/api/v1/gateway-agent/state", async (c) => {
    if (!agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
    if (!streams) return c.json({ error: "gateway_not_configured" }, 503);
    const after = Number(c.req.query("after") ?? -1);
    const withIdentity = c.req.query("identity") === "1";
    // Checked (and rotated when due) before the generation is read, so a rotation is served now.
    if (withIdentity) await activeIdentityKey(db, config.GATEWAY_AGENT_TOKEN!);
    const stream = withIdentity ? streams.identity : streams.plain;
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
          stream.wait(after, WAIT_MS, signal).then((value) => ({ generation: value })),
          probeWatcher.wait(newest, WAIT_MS, signal).then(() => ({ generation })),
        ]);
        done.abort();
        generation = Math.max(woke.generation, await currentGeneration(db));
        if (generation <= after) probes = await dispatchableProbes(db, cursor);
      }
    } else if (generation <= after)
      generation = await stream.wait(after, WAIT_MS, c.req.raw.signal);
    if (generation <= after && probes.length)
      return c.json({ probes, cursor: probes.at(-1)!.seq }, 202);
    if (generation <= after) return c.body(null, 204);
    const signed = await stream.signed(generation);
    return c.json(
      { generation: signed.generation, body: signed.body, signature: signed.signature },
      200,
    );
  });

  if (streams)
    registerAgentStream(app, config, db, {
      access: streams.identity,
      deltas: streams.deltas,
      probeWatcher,
      agentAllowed,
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
      !route.membersEnabled ||
      (route.memberRolesOnly && !record.app.roles.some((rule) => roles.includes(rule.role.key))) ||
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
      const session = await tx.gatewaySession.create({
        data: {
          tokenHash: digestHex(token),
          userId: record.userId,
          routeId: route.id,
          sessionId: record.session!.id,
          expiresAt: record.session!.expiresAt,
        },
      });
      // The app has now seen this person (the directory API answers about them from here on).
      await tx.appSubjectLink.upsert({
        where: { routeId_subject: { routeId: route.id, subject: record.userId } },
        create: {
          routeId: route.id,
          subject: record.userId,
          kind: "MEMBER",
          userId: record.userId,
          lastSeenAt: now,
        },
        update: { lastSeenAt: now, lostAccessAt: null },
      });
      // The insert's trigger bumped the generation in this transaction (the row stays locked
      // until commit): every access state at this generation or later has decided this session.
      return { session, generation: await currentGeneration(tx) };
    });
    if (!created) return c.json({ error: "invalid_code" }, 400);
    return c.json(
      {
        token,
        hash: created.session.tokenHash,
        expiresAt: created.session.expiresAt.getTime(),
        generation: created.generation,
        returnUrl: record.returnUrl,
        persistent: true,
        principal: {
          kind: "member",
          user: {
            id: record.user.id,
            username: record.user.username,
            email: record.user.email,
            roles: [...roles].sort(),
            name: record.user.displayName,
          },
        },
      },
      200,
    );
  });

  /** Sign-outs at an app (`/_hsulab/logout`): the agent ended them already; the rest follow. */
  app.post("/api/v1/gateway-agent/sessions/revoke", async (c) => {
    if (!agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
    const parsed = revokeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const where = { tokenHash: { in: parsed.data.hashes } };
    const members = await db.gatewaySession.findMany({ where, select: { id: true } });
    if (members.length) await db.gatewaySession.deleteMany({ where });
    await revokeGuestSessions(db, parsed.data.hashes);
    return c.json({ ok: true }, 200);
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
