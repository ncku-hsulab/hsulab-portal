import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { hostname } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { connect } from "node:tls";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  AccessIndex,
  accessStateSchema,
  checkAccess,
  cookieNames,
  digestHex,
  readCookie,
  TokenLimiter,
  type AccessState,
} from "./gateway-access.ts";
import {
  configProblems,
  gatewayConfigSchema,
  parseCidrList,
  renderTraefik,
  verifyConfig,
  type GatewayConfig,
  type RenderOptions,
} from "./gateway-config.ts";

/**
 * Apps-gateway agent, next to Traefik. It pulls the signed configuration from Portal, verifies
 * the signature and every invariant again, never goes back to an older version, and replaces
 * Traefik's dynamic file atomically. The last applied version is kept on disk, so the gateway
 * keeps serving it when Portal is unreachable or after a restart.
 */

const settingsSchema = z.object({
  PORTAL_INTERNAL_URL: z.url(),
  /** Where browsers sign in (the gateway redirects there). */
  PORTAL_PUBLIC_ORIGIN: z.url(),
  GATEWAY_AGENT_TOKEN: z.string().min(32),
  GATEWAY_CONFIG_PUBLIC_KEY: z.string().min(40),
  GATEWAY_DYNAMIC_FILE: z.string().default("/etc/traefik/dynamic/apps.yaml"),
  GATEWAY_STATE_DIR: z.string().default("/var/lib/gateway-agent"),
  GATEWAY_AGENT_ID: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/)
    .default(hostname().slice(0, 64)),
  GATEWAY_POLL_SECONDS: z.coerce.number().int().min(5).max(600).default(15),
  GATEWAY_MAINTENANCE_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
  // Only when Traefik does not share the agent's network namespace (the pod default does).
  GATEWAY_MAINTENANCE_BIND: z.string().default("127.0.0.1"),
  GATEWAY_MAINTENANCE_URL: z.url().optional(),
  /** The access check and sign-in callback, on loopback next to Traefik. */
  GATEWAY_AUTH_PORT: z.coerce.number().int().min(1).max(65535).default(8082),
  GATEWAY_AUTH_URL: z.url().optional(),
  GATEWAY_CERT_RESOLVER: z.string().default("letsencrypt"),
  /** Traefik's TLS entrypoint, probed locally to report the wildcard certificate's expiry. */
  GATEWAY_TLS_PROBE: z
    .string()
    .regex(/^[A-Za-z0-9.-]+:\d{1,5}$/)
    .default("127.0.0.1:8443"),
  GATEWAY_BLOCKED_CIDRS: z.string().optional(),
});
type Settings = z.infer<typeof settingsSchema>;

export type Signed = { version: number; body: string; signature: string };

/**
 * Decides whether a signed configuration may replace what is applied. Returns the parsed
 * configuration, or why it was refused (the applied one then stays in place).
 */
export function acceptConfig(
  signed: Signed,
  appliedVersion: number | null,
  publicKey: string,
  blocked: string | undefined,
): { config: GatewayConfig } | { refused: string } {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return { refused: "bad_signature" };
  let parsed: GatewayConfig;
  try {
    parsed = gatewayConfigSchema.parse(JSON.parse(signed.body));
  } catch {
    return { refused: "bad_schema" };
  }
  if (parsed.version !== signed.version) return { refused: "version_mismatch" };
  // A replayed or restored older version never replaces a newer one.
  if (appliedVersion !== null && parsed.version < appliedVersion)
    return { refused: "older_version" };
  const problems = configProblems(parsed, parseCidrList(blocked));
  if (problems.length) return { refused: `invalid: ${problems[0]}` };
  return { config: parsed };
}

async function writeAtomically(path: string, contents: string) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, contents, { mode: 0o600 });
  await rename(temporary, path);
}

/**
 * Expiry of the certificate Traefik serves for the suffix, read over a local TLS handshake
 * (Traefik keeps acme.json private to itself). Null until a real wildcard certificate is served.
 */
function certificateExpiry(probe: string, suffix: string | null): Promise<string | null> {
  if (!suffix) return Promise.resolve(null);
  const [host = "127.0.0.1", port = "8443"] = probe.split(":");
  return new Promise((resolve) => {
    const socket = connect({
      host,
      port: Number(port),
      servername: `gateway-probe.${suffix}`,
      rejectUnauthorized: false,
      timeout: 5000,
    });
    const done = (value: string | null) => {
      socket.destroy();
      resolve(value);
    };
    socket.once("secureConnect", () => {
      const certificate = socket.getPeerCertificate();
      const names = certificate.subjectaltname ?? "";
      done(
        names.split(", ").includes(`DNS:*.${suffix}`) && certificate.valid_to
          ? new Date(certificate.valid_to).toISOString()
          : null,
      );
    });
    socket.once("timeout", () => done(null));
    socket.once("error", () => done(null));
  });
}

const maintenancePage = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>服務暫停中</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f5f0;color:#191c18"><main style="max-width:28rem;padding:2rem;text-align:center"><h1 style="font-size:1.4rem">這個服務目前暫停中</h1><p style="color:#5b6157">管理員暫時停用了這個入口，請稍後再試或聯絡實驗室管理員。</p></main></body></html>`;

export { settingsSchema as agentSettingsSchema };

export type SignedAccess = { generation: number; body: string; signature: string };

/** A newer signed access state, parsed; null when it must not replace the current one. */
export function acceptAccess(
  signed: SignedAccess,
  current: number | null,
  publicKey: string,
): AccessState | null {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return null;
  const parsed = accessStateSchema.safeParse(JSON.parse(signed.body));
  if (!parsed.success || parsed.data.generation !== signed.generation) return null;
  if (current !== null && parsed.data.generation < current) return null;
  return parsed.data;
}

const callbackPage = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登入連結已失效</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f5f0;color:#191c18"><main style="max-width:28rem;padding:2rem;text-align:center"><h1 style="font-size:1.4rem">登入連結已失效</h1><p style="color:#5b6157">請回到原本的網址重新開啟。</p></main></body></html>`;

export async function runAgent(settings: Settings) {
  const stopping = new AbortController();
  const wait = (ms: number) => pause(ms, undefined, { signal: stopping.signal }).catch(() => {});
  const lastGood = join(settings.GATEWAY_STATE_DIR, "last-good.json");
  const lastAccess = join(settings.GATEWAY_STATE_DIR, "access.json");
  const authUrl =
    settings.GATEWAY_AUTH_URL ??
    `http://${settings.GATEWAY_MAINTENANCE_BIND}:${settings.GATEWAY_AUTH_PORT}`;
  const options: RenderOptions = {
    authUrl: authUrl.replace(/\/$/, ""),
    maintenanceUrl:
      settings.GATEWAY_MAINTENANCE_URL ?? `http://127.0.0.1:${settings.GATEWAY_MAINTENANCE_PORT}`,
    certResolver: settings.GATEWAY_CERT_RESOLVER,
  };
  let applied: GatewayConfig | null = null;
  let lastError: string | null = null;
  let access: AccessIndex | null = null;
  const limiter = new TokenLimiter();
  const usage = new Map<string, { count: number; lastUsedAt: number }>();
  /** Sessions signed in here, kept until a state issued after them includes or drops them. */
  const local = new Map<
    string,
    { at: number; row: AccessState["sessions"][number]; user: AccessState["users"][number] }
  >();
  async function apply(signed: Signed, source: "portal" | "disk") {
    const decision = acceptConfig(
      signed,
      applied?.version ?? null,
      settings.GATEWAY_CONFIG_PUBLIC_KEY,
      settings.GATEWAY_BLOCKED_CIDRS,
    );
    if ("refused" in decision) {
      lastError = `${source}: ${decision.refused}`;
      return;
    }
    if (applied?.version === decision.config.version) return;
    await writeAtomically(
      settings.GATEWAY_DYNAMIC_FILE,
      `${JSON.stringify(renderTraefik(decision.config, options), null, 2)}\n`,
    );
    if (source === "portal") await writeAtomically(lastGood, JSON.stringify(signed));
    applied = decision.config;
    lastError = null;
    process.stdout.write(`Applied gateway configuration v${applied.version} (${source}).\n`);
  }

  async function applyAccess(signed: SignedAccess, source: "portal" | "disk") {
    const state = acceptAccess(
      signed,
      access?.generation ?? null,
      settings.GATEWAY_CONFIG_PUBLIC_KEY,
    );
    if (!state) {
      lastError = `${source}: access state refused`;
      return;
    }
    const next = new AccessIndex(state);
    const issued = Date.parse(state.issuedAt);
    for (const [hash, entry] of local) {
      if (issued > entry.at) local.delete(hash);
      else if (!next.sessions.has(hash)) next.addSession(entry.row, entry.user);
    }
    access = next;
    if (source === "portal") await writeAtomically(lastAccess, JSON.stringify(signed));
  }

  // Serve the last verified configuration and access state before Portal answers.
  try {
    await apply(JSON.parse(await readFile(lastGood, "utf8")) as Signed, "disk");
  } catch {
    process.stdout.write("No stored gateway configuration yet.\n");
  }
  try {
    await applyAccess(JSON.parse(await readFile(lastAccess, "utf8")) as SignedAccess, "disk");
  } catch {
    process.stdout.write("No stored access state yet; denying until Portal answers.\n");
  }

  const server = createServer((request, response) => {
    if (request.url === "/healthz") {
      response.writeHead(applied ? 200 : 503, { "content-type": "text/plain" });
      response.end(applied ? `v${applied.version}` : "no configuration");
      return;
    }
    response.writeHead(503, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": "300",
    });
    response.end(maintenancePage);
  });
  server.listen(settings.GATEWAY_MAINTENANCE_PORT, settings.GATEWAY_MAINTENANCE_BIND);

  const headers = { authorization: `Bearer ${settings.GATEWAY_AGENT_TOKEN}` };
  const portal = settings.PORTAL_INTERNAL_URL.replace(/\/$/, "");

  function send(response: ServerResponse, status: number, head: Record<string, string>, body = "") {
    response.writeHead(status, head);
    response.end(body);
  }
  const header = (request: IncomingMessage) => (name: string) => {
    const value = request.headers[name];
    return Array.isArray(value) ? value.join(", ") : value;
  };

  /** Traefik's forwardAuth: one memory lookup, never a call to Portal. */
  function check(request: IncomingMessage, response: ServerResponse, url: URL) {
    const get = header(request);
    const result = checkAccess(
      applied,
      access,
      limiter,
      {
        routeId: url.searchParams.get("route") ?? "",
        ruleKey: url.searchParams.get("rule") ?? "",
        method: (get("x-forwarded-method") ?? "GET").toUpperCase(),
        proto: get("x-forwarded-proto") === "http" ? "http" : "https",
        host: (get("x-forwarded-host") ?? "").toLowerCase(),
        uri: get("x-forwarded-uri") ?? "/",
        accept: get("accept") ?? "",
        headers: get,
      },
      {
        portalOrigin: settings.PORTAL_PUBLIC_ORIGIN,
        now: Date.now(),
        newState: () => randomBytes(32).toString("base64url"),
      },
    );
    if (result.tokenId) {
      const entry = usage.get(result.tokenId) ?? { count: 0, lastUsedAt: 0 };
      entry.count += 1;
      entry.lastUsedAt = Date.now();
      usage.set(result.tokenId, entry);
    }
    send(response, result.status, result.headers, result.body);
  }

  /** The end of a sign-in: Portal hands over a session for this browser on this app. */
  async function callback(request: IncomingMessage, response: ServerResponse, url: URL) {
    const get = header(request);
    const host = (get("host") ?? "").toLowerCase();
    const proto = get("x-forwarded-proto") === "http" ? "http" : "https";
    const route = applied?.routes.find((item) => item.host === host && item.enabled);
    const names = cookieNames(proto === "https");
    const state = readCookie(get("cookie"), names.state);
    const code = url.searchParams.get("code") ?? "";
    const fail = () =>
      send(
        response,
        400,
        { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        callbackPage,
      );
    if (!route || !state || !access) return fail();
    try {
      const reply = await fetch(`${portal}/api/v1/gateway-agent/redeem`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ code, state, routeId: route.id, host }),
        signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
      });
      if (reply.status !== 200) return fail();
      const data = z
        .object({
          token: z.string().min(32),
          hash: z.string(),
          expiresAt: z.number().int(),
          returnUrl: z.url(),
          user: z.object({
            id: z.uuid(),
            username: z.string(),
            email: z.string(),
            roles: z.array(z.string()),
          }),
        })
        .parse(await reply.json());
      const target = new URL(data.returnUrl);
      if (target.host !== host || data.hash !== digestHex(data.token)) return fail();
      const row = {
        hash: data.hash,
        user: data.user.id,
        route: route.id,
        expiresAt: data.expiresAt,
      };
      access.addSession(row, data.user);
      local.set(data.hash, { at: Date.now(), row, user: data.user });
      const secure = proto === "https" ? "; Secure" : "";
      const maxAge = Math.max(0, Math.floor((data.expiresAt - Date.now()) / 1000));
      response.writeHead(303, {
        location: target.href,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "set-cookie": [
          `${names.session}=${data.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`,
          `${names.state}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
        ],
      });
      response.end();
    } catch {
      fail();
    }
  }

  const auth = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://gateway.local");
    if (url.pathname === "/check") return check(request, response, url);
    if (url.pathname === "/_hsulab/auth/callback") return void callback(request, response, url);
    if (url.pathname === "/healthz")
      return send(
        response,
        access ? 200 : 503,
        { "content-type": "text/plain" },
        access ? `access g${access.generation}` : "no access state",
      );
    send(response, 404, { "content-type": "text/plain" }, "not found");
  });
  auth.keepAliveTimeout = 65_000;
  auth.listen(settings.GATEWAY_AUTH_PORT, settings.GATEWAY_MAINTENANCE_BIND);

  /** Waits for each newer access state; Portal answers as soon as anything changes. */
  async function follow() {
    while (!stopped) {
      try {
        const after = access?.generation ?? -1;
        const reply = await fetch(`${portal}/api/v1/gateway-agent/state?after=${after}`, {
          headers,
          signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(40_000)]),
        });
        if (reply.status === 200) await applyAccess((await reply.json()) as SignedAccess, "portal");
        else if (reply.status !== 204) {
          lastError = `portal: access state HTTP ${reply.status}`;
          await wait(2000);
        }
      } catch {
        lastError = "portal: unreachable (keeping the current access state)";
        await wait(2000);
      }
    }
  }

  async function flushUsage() {
    if (!usage.size) return;
    const items = [...usage].map(([tokenId, entry]) => ({
      tokenId,
      count: entry.count,
      lastUsedAt: new Date(entry.lastUsedAt).toISOString(),
    }));
    usage.clear();
    try {
      await fetch(`${portal}/api/v1/gateway-agent/usage`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ items }),
        signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
      });
    } catch {
      /* Usage is a convenience; a lost minute is acceptable. */
    }
  }
  async function tick() {
    try {
      const response = await fetch(`${portal}/api/v1/gateway-agent/config`, {
        headers,
        signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
      });
      if (response.status === 200) await apply((await response.json()) as Signed, "portal");
      else if (response.status !== 204) lastError = `portal: HTTP ${response.status}`;
    } catch {
      lastError = "portal: unreachable (keeping the applied configuration)";
    }
    try {
      await fetch(`${portal}/api/v1/gateway-agent/report`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          agentId: settings.GATEWAY_AGENT_ID,
          appliedVersion: applied?.version ?? null,
          error: lastError?.slice(0, 500) ?? null,
          certificateNotAfter: await certificateExpiry(
            settings.GATEWAY_TLS_PROBE,
            applied?.suffix ?? null,
          ),
        }),
        signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
      });
    } catch {
      /* Reported again next tick. */
    }
  }

  let stopped = false;
  const stop = () => {
    stopped = true;
    stopping.abort();
    clearInterval(usageTimer);
    server.close();
    auth.close();
    server.closeAllConnections();
    auth.closeAllConnections();
  };
  void follow();
  const usageTimer = setInterval(() => void flushUsage(), 60_000);
  usageTimer.unref();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  while (!stopped) {
    await tick();
    await wait(settings.GATEWAY_POLL_SECONDS * 1000);
  }
}

if (import.meta.main) await runAgent(settingsSchema.parse(process.env));
