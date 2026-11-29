import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { hostname, networkInterfaces } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { connect } from "node:tls";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  ACCESS_STATE_MAX_AGE_MS,
  AccessIndex,
  accessStateSchema,
  checkAccess,
  cookieNames,
  digestHex,
  readCookie,
  TokenLimiter,
  type AccessState,
} from "./gateway-access.ts";
import { IdentitySigner, unsealIdentityKey } from "./gateway-identity.ts";
import {
  probeBatchSchema,
  refusedOutcome,
  runProbe,
  type ProbeJob,
  type ProbeOutcome,
} from "./probe-check.ts";
import {
  configProblems,
  gatewayConfigSchema,
  parseCidrList,
  renderTraefik,
  targetProblem,
  verifyConfig,
  type GatewayConfig,
  type RenderOptions,
} from "./gateway-config.ts";

/**
 * Apps-gateway agent serving Traefik. It pulls signed configuration from Portal, verifies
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
  // Legacy standalone defaults to loopback; independent deployment binds its private Service.
  GATEWAY_MAINTENANCE_BIND: z.string().default("127.0.0.1"),
  GATEWAY_MAINTENANCE_URL: z.url().optional(),
  /** Access check and sign-in callback, with a configurable local or private-Service URL. */
  GATEWAY_AUTH_PORT: z.coerce.number().int().min(1).max(65535).default(8082),
  GATEWAY_AUTH_URL: z.url().optional(),
  GATEWAY_WAN_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  GATEWAY_CERT_RESOLVER: z.string().default("letsencrypt"),
  /** Traefik's local or shared-Service TLS entrypoint for wildcard certificate expiry. */
  GATEWAY_TLS_PROBE: z
    .string()
    .regex(/^[A-Za-z0-9.-]+:\d{1,5}$/)
    .default("127.0.0.1:8443"),
  GATEWAY_BLOCKED_CIDRS: z.string().optional(),
  /** Approved headless Service selecting every shared ingress pod, including unready pods. */
  GATEWAY_INGRESS_POD_HOST: z.hostname().optional(),
});
type Settings = z.infer<typeof settingsSchema>;

export type Signed = { version: number; body: string; signature: string };

/** Age at which the agent asks Portal for a newly signed access state. */
const ACCESS_RENEW_AGE_MS = ACCESS_STATE_MAX_AGE_MS / 2;
/** Least time between two such requests once one has succeeded. */
const ACCESS_RENEW_GAP_MS = 30_000;
/**
 * Portal restarts (rolling releases) briefly drop the connection. A failure to reach Portal is
 * reported only once it has lasted this long; the held state keeps serving meanwhile, and a
 * state that actually ages out is reported as `access_state_stale` regardless.
 */
export const PORTAL_OUTAGE_GRACE_MS = 90_000;

/** Errors that only mean Portal could not be reached; signature or policy refusals never match. */
export const isOutage = (error: string | null) =>
  error === "portal: access state unavailable" ||
  error === "portal: unreachable (keeping the applied configuration)" ||
  /^portal: (access state )?HTTP \d+$/.test(error ?? "");

/** Remembers when an outage began so a brief one never reaches the heartbeat. */
export function outageTracker(graceMs = PORTAL_OUTAGE_GRACE_MS) {
  let since: number | null = null;
  return {
    fail(now = Date.now()) {
      since ??= now;
    },
    ok() {
      since = null;
    },
    lasting(now = Date.now()) {
      return since !== null && now - since >= graceMs;
    },
  };
}

/** Exact interface hosts protect this agent independently of Portal's signed policy. */
export function runtimeBlockedCidrs(
  blocked: string | undefined,
  interfaces = networkInterfaces(),
): string {
  const hosts = Object.values(interfaces).flatMap((entries) =>
    (entries ?? []).map(
      ({ address, family }) => `${address.split("%")[0]}/${family === "IPv4" ? 32 : 128}`,
    ),
  );
  return [blocked, ...hosts].filter(Boolean).join(",");
}

/** Resolve both address families; partial DNS failures cannot silently omit self targets. */
export async function discoverIngressCidrs(
  hosts: string[],
  query?: (host: string, family: 4 | 6) => Promise<string[]>,
): Promise<string> {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const resolve =
    query ?? ((host, family) => (family === 4 ? resolver.resolve4(host) : resolver.resolve6(host)));
  const addresses = await Promise.all(
    [...new Set(hosts)].map(async (host) => {
      const replies = await Promise.allSettled([resolve(host, 4), resolve(host, 6)]);
      const ips: string[] = [];
      for (const reply of replies) {
        if (reply.status === "fulfilled") ips.push(...reply.value);
        else if (
          !(
            reply.reason &&
            typeof reply.reason === "object" &&
            "code" in reply.reason &&
            reply.reason.code === "ENODATA"
          )
        )
          throw new Error("Ingress DNS unavailable");
      }
      if (!ips.length || ips.some((address) => !isIP(address)))
        throw new Error("Ingress DNS has no valid addresses");
      return ips.map((address) => `${address}/${isIP(address) === 4 ? 32 : 128}`);
    }),
  );
  return addresses.flat().join(",");
}

/**
 * Decides whether a signed configuration may replace what is applied. Returns the parsed
 * configuration, or why it was refused (the applied one then stays in place).
 */
export function acceptConfig(
  signed: Signed,
  appliedVersion: number | null,
  publicKey: string,
  blocked: string | undefined,
  wanEnabled = false,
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
  if (!wanEnabled && parsed.routes.some((route) => route.ingress === "WAN"))
    return { refused: "wan_ingress_not_configured" };
  return { config: parsed };
}

export async function writeAtomically(path: string, contents: string, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, contents, { mode });
  // Preserve the intended sharing mode even with a restrictive process umask.
  await chmod(temporary, mode);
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

/** Probes run at once by one agent; more in the same moment are skipped (Portal times them out). */
export const PROBE_CONCURRENCY = 8;

/**
 * Runs a probe unless this agent's own hard blocks (interface addresses, operator blocks,
 * discovered ingress pods) refuse its target; Portal checked the approved networks already.
 */
export async function probeLocally(
  job: ProbeJob,
  blocked: string,
  run: (job: ProbeJob) => Promise<ProbeOutcome> = runProbe,
): Promise<ProbeOutcome> {
  try {
    if (targetProblem(job.host, [], parseCidrList(blocked), true)) return refusedOutcome(job);
  } catch {
    return refusedOutcome(job);
  }
  return run(job);
}

const maintenancePage = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>服務暫停中</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f5f0;color:#191c18"><main style="max-width:28rem;padding:2rem;text-align:center"><h1 style="font-size:1.4rem">這個服務目前暫停中</h1><p style="color:#5b6157">管理員暫時停用了這個入口，請稍後再試或聯絡實驗室管理員。</p></main></body></html>`;

export { settingsSchema as agentSettingsSchema };

export type SignedAccess = { generation: number; body: string; signature: string };

/** A signed access state at the current or newer generation; null when refused. */
export function acceptAccess(
  signed: SignedAccess,
  current: number | null,
  publicKey: string,
  now = Date.now(),
): AccessState | null {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return null;
  try {
    const parsed = accessStateSchema.safeParse(JSON.parse(signed.body));
    if (!parsed.success || parsed.data.generation !== signed.generation) return null;
    if (current !== null && parsed.data.generation < current) return null;
    if (Date.parse(parsed.data.issuedAt) > now) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/**
 * The identity signer for an accepted state, or null when it carries no key (Portal without
 * identity support) or one this agent cannot open (sealed for another agent token).
 */
export function identitySigner(
  state: AccessState,
  agentToken: string,
  issuer: string,
): IdentitySigner | null {
  if (!state.identityKey) return null;
  const key = unsealIdentityKey(state.identityKey.sealed, state.identityKey.kid, agentToken);
  return key ? new IdentitySigner(key, state.identityKey.kid, issuer) : null;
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
    wanEnabled: settings.GATEWAY_WAN_ENABLED,
  };
  let applied: GatewayConfig | null = null;
  /** The signed copy behind `applied`, re-verified when Portal reports it unchanged. */
  let appliedSigned: Signed | null = null;
  let lastError: string | null = null;
  let access: AccessIndex | null = null;
  let accessError: string | null = null;
  let identity: IdentitySigner | null = null;
  let identityError: string | null = null;
  const accessOutage = outageTracker();
  const configOutage = outageTracker();
  let ingressBlocks: ReturnType<typeof parseCidrList> | null = null;
  let ingressError: string | null = null;
  async function refreshIngress() {
    if (!settings.GATEWAY_INGRESS_POD_HOST) return;
    try {
      const hosts = [
        settings.GATEWAY_INGRESS_POD_HOST,
        settings.GATEWAY_TLS_PROBE.split(":")[0]!,
        new URL(options.authUrl).hostname,
        new URL(options.maintenanceUrl).hostname,
      ];
      const discovered = await discoverIngressCidrs(hosts);
      ingressBlocks = parseCidrList(
        runtimeBlockedCidrs([settings.GATEWAY_BLOCKED_CIDRS, discovered].filter(Boolean).join(",")),
      );
      ingressError = null;
    } catch {
      ingressBlocks = null;
      ingressError = "ingress_discovery_unavailable";
    }
  }
  const limiter = new TokenLimiter();
  const usage = new Map<string, { count: number; lastUsedAt: number }>();
  /** Sessions signed in here, kept until a state issued after them includes or drops them. */
  const local = new Map<
    string,
    { at: number; row: AccessState["sessions"][number]; user: AccessState["users"][number] }
  >();
  async function apply(signed: Signed, source: "portal" | "disk") {
    if (settings.GATEWAY_INGRESS_POD_HOST && !ingressBlocks) return;
    const decision = acceptConfig(
      signed,
      applied?.version ?? null,
      settings.GATEWAY_CONFIG_PUBLIC_KEY,
      [
        runtimeBlockedCidrs(settings.GATEWAY_BLOCKED_CIDRS),
        ...(ingressBlocks ?? []).map((cidr) => cidr.text),
      ]
        .filter(Boolean)
        .join(","),
      settings.GATEWAY_WAN_ENABLED,
    );
    if ("refused" in decision) {
      lastError = `${source}: ${decision.refused}`;
      return;
    }
    if (applied?.version === decision.config.version) {
      lastError = null;
      return;
    }
    await writeAtomically(
      settings.GATEWAY_DYNAMIC_FILE,
      `${JSON.stringify(renderTraefik(decision.config, options), null, 2)}\n`,
      0o640,
    );
    if (source === "portal") await writeAtomically(lastGood, JSON.stringify(signed));
    applied = decision.config;
    appliedSigned = signed;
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
      accessError = `${source}: access state refused`;
      return false;
    }
    const next = new AccessIndex(state);
    const issued = Date.parse(state.issuedAt);
    for (const [hash, entry] of local) {
      if (issued > entry.at) local.delete(hash);
      else if (!next.sessions.has(hash)) next.addSession(entry.row, entry.user);
    }
    access = next;
    accessError = null;
    // A new signer per state: cached assertions never outlive the data they were made from.
    identity = identitySigner(state, settings.GATEWAY_AGENT_TOKEN, settings.PORTAL_PUBLIC_ORIGIN);
    identityError = state.identityKey && !identity ? "identity_key_unusable" : null;
    if (source === "portal") await writeAtomically(lastAccess, JSON.stringify(signed));
    return true;
  }

  // Serve the last verified configuration and access state before Portal answers.
  await refreshIngress();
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
    if (settings.GATEWAY_INGRESS_POD_HOST) {
      const route = applied?.routes.find((item) => item.id === url.searchParams.get("route"));
      if (
        !ingressBlocks ||
        (route && targetProblem(route.upstream.host, [], ingressBlocks, true))
      ) {
        response.writeHead(503, {
          "content-type": "application/json",
          "cache-control": "no-store",
          "retry-after": "5",
        });
        response.end(
          JSON.stringify({
            error: ingressBlocks ? "ingress_self_target" : "ingress_discovery_unavailable",
          }),
        );
        return;
      }
    }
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
        identity,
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
            name: z.string().max(200).optional(),
            picture: z
              .url({ protocol: /^https$/ })
              .max(2048)
              .optional(),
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
    if (url.pathname === "/healthz") {
      const fresh = (access?.fresh(Date.now()) ?? false) && !ingressError;
      return send(
        response,
        fresh ? 200 : 503,
        { "content-type": "text/plain" },
        ingressError ??
          (access
            ? `${fresh ? "access" : "stale access"} g${access.generation}`
            : "no access state"),
      );
    }
    send(response, 404, { "content-type": "text/plain" }, "not found");
  });
  auth.keepAliveTimeout = 65_000;
  auth.listen(settings.GATEWAY_AUTH_PORT, settings.GATEWAY_MAINTENANCE_BIND);

  let probesRunning = 0;
  /** Runs one queued probe in the background and posts its fixed-code result. */
  function startProbe(job: ProbeJob) {
    if (probesRunning >= PROBE_CONCURRENCY) return;
    probesRunning += 1;
    // Without proof of the ingress pods' own addresses, nothing is probed.
    const unproven = Boolean(settings.GATEWAY_INGRESS_POD_HOST && !ingressBlocks);
    const blocked = [
      runtimeBlockedCidrs(settings.GATEWAY_BLOCKED_CIDRS),
      ...(ingressBlocks ?? []).map((cidr) => cidr.text),
    ]
      .filter(Boolean)
      .join(",");
    void (unproven ? Promise.resolve(refusedOutcome(job)) : probeLocally(job, blocked))
      .then((outcome) =>
        fetch(`${portal}/api/v1/gateway-agent/probe-results`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ agentId: settings.GATEWAY_AGENT_ID, probeId: job.id, ...outcome }),
          signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
        }),
      )
      .catch(() => {
        /* A lost result reads as missing; Portal's deadline finishes the probe. */
      })
      .finally(() => {
        probesRunning -= 1;
      });
  }

  /** Waits for each newer access state; Portal answers as soon as anything changes. */
  async function follow() {
    // When a signed state was last accepted from Portal (local clock); never for a disk copy.
    let renewedAt = 0;
    // The newest probe this agent has been handed; probes arrive on the same long poll.
    let probeCursor = 0;
    while (!stopped) {
      try {
        // An empty reply means "unchanged" and never resets the state's age. Only a newly
        // signed state does, so one is requested (after=-1, even at the same generation) once
        // the held copy is halfway to stale. The gap bounds requests if Portal's clock lags.
        const now = Date.now();
        const renew =
          !access ||
          (now - access.issuedAt >= ACCESS_RENEW_AGE_MS && now - renewedAt >= ACCESS_RENEW_GAP_MS);
        const after = !access || renew ? -1 : access.generation;
        const reply = await fetch(
          `${portal}/api/v1/gateway-agent/state?after=${after}&probe=${probeCursor}&identity=1`,
          {
            headers,
            signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(40_000)]),
          },
        );
        if (![200, 202, 204, 304].includes(reply.status)) accessOutage.fail();
        else accessOutage.ok();
        if (reply.status === 202) {
          // Unchanged state with probes queued: start them and wait again at once.
          const batch = probeBatchSchema.safeParse(await reply.json().catch(() => null));
          if (!batch.success) await wait(2000);
          else {
            probeCursor = Math.max(probeCursor, batch.data.cursor);
            for (const job of batch.data.probes) startProbe(job);
          }
        } else if (reply.status === 200) {
          if (await applyAccess((await reply.json()) as SignedAccess, "portal"))
            renewedAt = Date.now();
          else await wait(2000);
        } else if (reply.status === 204 || reply.status === 304) {
          // Unchanged: keep the current state and wait again. Portal answers a full request
          // at once, so an empty reply to one is unexpected and waits before retrying.
          if (isOutage(accessError)) accessError = null;
          if (after === -1) await wait(2000);
        } else {
          accessError = `portal: access state HTTP ${reply.status}`;
          await wait(2000);
        }
      } catch {
        if (stopped) break;
        accessOutage.fail();
        accessError = "portal: access state unavailable";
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
    await refreshIngress();
    try {
      // With `after`, Portal answers 204 while its latest version is exactly the applied one;
      // any other version (newer, or an older one after a restore) comes back in full.
      const held = appliedSigned;
      const response = await fetch(
        `${portal}/api/v1/gateway-agent/config${held ? `?after=${held.version}` : ""}`,
        {
          headers,
          signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
        },
      );
      if (response.status === 200 || response.status === 204) configOutage.ok();
      else configOutage.fail();
      if (response.status === 200) await apply((await response.json()) as Signed, "portal");
      // Unchanged: verify the held signed copy again against the current invariants.
      else if (response.status === 204 && held) await apply(held, "portal");
      else if (response.status !== 204) lastError = `portal: HTTP ${response.status}`;
    } catch {
      configOutage.fail();
      lastError = "portal: unreachable (keeping the applied configuration)";
    }
    try {
      await fetch(`${portal}/api/v1/gateway-agent/report`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          agentId: settings.GATEWAY_AGENT_ID,
          appliedVersion: applied?.version ?? null,
          error:
            [
              ingressError,
              identityError,
              !access
                ? "access_state_missing"
                : !access.fresh(Date.now())
                  ? "access_state_stale"
                  : null,
              // Portal-side outages count only once they outlast a rolling restart.
              isOutage(accessError) && !accessOutage.lasting() ? null : accessError,
              isOutage(lastError) && !configOutage.lasting() && applied ? null : lastError,
            ]
              .filter(Boolean)
              .join("; ")
              .slice(0, 500) || null,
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
