import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import Provider, { interactionPolicy } from "oidc-provider";
import type {
  Adapter,
  ClientMetadata,
  Configuration,
  InteractionResults,
  JWKS,
} from "oidc-provider";
import { z } from "zod";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import { oidcAdapter } from "./oidc-adapter.ts";
import { sessionCookieName, sessionDigest } from "./security.ts";
import { serveMemberDirectory } from "./member-directory.ts";

const clientSchema = z
  .array(
    z
      .object({
        client_id: z.string().min(1),
        redirect_uris: z.array(z.url()).min(1),
        token_endpoint_auth_method: z.enum(["none", "client_secret_basic", "client_secret_post"]),
        id_token_signed_response_alg: z.enum(["ES256", "RS256"]),
        client_secret: z.string().min(32).optional(),
      })
      .passthrough(),
  )
  .min(1);

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when OIDC is enabled`);
  return value;
}

export function createOidcProvider(config: Config, db: Db): Provider {
  const issuer = required(config.OIDC_ISSUER, "OIDC_ISSUER");
  const parsedIssuer = new URL(issuer);
  if (
    parsedIssuer.protocol !== "https:" &&
    !["127.0.0.1", "localhost"].includes(parsedIssuer.hostname)
  )
    throw new Error("OIDC issuer requires HTTPS");
  if (parsedIssuer.pathname !== "/" || parsedIssuer.search || parsedIssuer.hash)
    throw new Error("OIDC issuer must be an origin without a path");
  const key = Buffer.from(required(config.OIDC_STORAGE_KEY, "OIDC_STORAGE_KEY"), "base64");
  if (key.length !== 32) throw new Error("OIDC_STORAGE_KEY must decode to 32 bytes");
  const keys = z
    .array(z.string().min(32))
    .min(2)
    .parse(JSON.parse(required(config.OIDC_COOKIE_KEYS, "OIDC_COOKIE_KEYS")));
  const jwks = z
    .object({
      keys: z
        .array(z.object({ kty: z.string(), kid: z.string(), d: z.string() }).passthrough())
        .min(1),
    })
    .parse(JSON.parse(required(config.OIDC_JWKS_JSON, "OIDC_JWKS_JSON"))) as JWKS;
  const clients = clientSchema.parse(
    JSON.parse(required(config.OIDC_CLIENTS_JSON, "OIDC_CLIENTS_JSON")),
  ) as ClientMetadata[];
  for (const client of clients) {
    const signingKeyType = client.id_token_signed_response_alg === "ES256" ? "EC" : "RSA";
    if (!jwks.keys.some((signingKey) => signingKey.kty === signingKeyType))
      throw new Error(`OIDC client ${client.client_id} has no matching signing key`);
    if (client.token_endpoint_auth_method !== "none" && !client.client_secret)
      throw new Error("Confidential OIDC client requires a secret");
    if (client.token_endpoint_auth_method === "none" && client.client_secret)
      throw new Error("Public OIDC client cannot have a secret");
    if (
      client.grant_types?.some(
        (grant) => grant !== "authorization_code" && grant !== "refresh_token",
      )
    )
      throw new Error("Only authorization_code and refresh_token grants are supported");
    if (
      client.grant_types?.includes("refresh_token") &&
      client.token_endpoint_auth_method === "none"
    )
      throw new Error("Refresh tokens are limited to confidential clients");
    if (client.response_types?.some((response) => response !== "code"))
      throw new Error("Only code response clients are supported");
  }
  const https = parsedIssuer.protocol === "https:";
  const policy = interactionPolicy.base();
  const loginPrompt = policy.get("login");
  if (!loginPrompt) throw new Error("OIDC login prompt is unavailable");
  loginPrompt.checks.add(
    new interactionPolicy.Check(
      "central_session",
      "Central login is missing or no longer valid",
      async (ctx) => {
        const accountId = ctx.oidc.session?.accountId;
        if (!accountId) return false;
        const token = readSessionCookie(ctx.req, sessionCookieName(config.PUBLIC_ORIGIN));
        if (!token) return true;
        const session = await db.session.findUnique({
          where: { tokenHash: sessionDigest(token) },
          select: {
            userId: true,
            revokedAt: true,
            expiresAt: true,
            user: { select: { status: true } },
          },
        });
        return (
          !session ||
          session.userId !== accountId ||
          Boolean(session.revokedAt) ||
          session.expiresAt <= new Date() ||
          session.user.status !== "ACTIVE"
        );
      },
    ),
  );
  const adapter = oidcAdapter(db, key);
  const bindings = adapter("CentralSessionBinding");
  const configuration: Configuration = {
    adapter,
    clients,
    jwks,
    cookies: {
      names: {
        session: https ? "__Host-hsulab_oidc" : "hsulab_oidc_dev",
        interaction: https ? "__Host-hsulab_interaction" : "hsulab_interaction_dev",
        resume: https ? "__Host-hsulab_resume" : "hsulab_resume_dev",
      },
      keys,
      long: { secure: https, httpOnly: true, sameSite: "lax", path: "/" },
      short: { secure: https, httpOnly: true, sameSite: "lax", path: "/" },
    },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: false },
      revocation: { enabled: true },
      introspection: { enabled: true },
      rpInitiatedLogout: { enabled: true },
    },
    pkce: { required: () => true },
    // Refresh tokens let confidential first-party apps renew their short sessions without a
    // browser round trip. Each use re-checks the bound central session (findAccount), so
    // central logout, revocation, disabling or role removal still cut access within minutes.
    issueRefreshToken: async (_ctx, client) => client.grantTypeAllowed("refresh_token"),
    rotateRefreshToken: false,
    // Lifetime is governed by the central-session binding, not the IdP's own cookie session.
    expiresWithSession: async () => false,
    ttl: {
      RefreshToken: CENTRAL_BINDING_SECONDS,
      AccessToken: 300,
      AuthorizationCode: 60,
      IdToken: 300,
      Grant: CENTRAL_BINDING_SECONDS,
      Session: 3600,
      Interaction: 600,
    },
    renderError: (ctx) => {
      ctx.type = "html";
      ctx.set("Cache-Control", "no-store");
      ctx.set(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      );
      ctx.body = page(
        "登入無法完成",
        "登入要求無效或已過期，請返回原應用重新開始。",
        config.PUBLIC_ORIGIN,
      );
    },
    claims: {
      openid: ["sub"],
      profile: ["name"],
      email: ["email", "email_verified"],
      roles: ["hsulab_roles"],
    },
    findAccount: async (ctx, subject, token) => {
      const clientId = ctx.oidc.client?.clientId;
      if (!clientId) return undefined;
      // Tokens are only as good as the central session that approved the grant.
      if (token && "grantId" in token && typeof token.grantId === "string") {
        if (!(await centralSessionActive(db, bindings, token.grantId, subject))) return undefined;
      }
      const [user, app] = await Promise.all([
        db.user.findUnique({
          where: { id: subject },
          include: { roles: { include: { role: true } } },
        }),
        db.application.findUnique({
          where: { oidcClientId: clientId },
          include: { roles: { include: { role: true } } },
        }),
      ]);
      if (!user || user.status !== "ACTIVE" || !app || !app.enabled || app.type !== "OIDC")
        return undefined;
      const roles = new Set(user.roles.map((row) => row.role.key));
      if (!app.roles.some((rule) => roles.has(rule.role.key))) return undefined;
      return {
        accountId: user.id,
        claims: async () => ({
          sub: user.id,
          email: user.email,
          email_verified: Boolean(user.emailVerifiedAt),
          name: user.displayName,
          hsulab_roles: user.roles.map((row) => row.role.key),
        }),
      };
    },
    interactions: { policy, url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
  };
  return new Provider(issuer, configuration);
}

/** Records which central session approved an OIDC grant (stored beside provider artifacts). */
export const CENTRAL_BINDING_SECONDS = 60 * 60 * 24 * 30;

async function centralSessionActive(
  db: Db,
  bindings: Adapter,
  grantId: string,
  subject: string,
): Promise<boolean> {
  const binding = await bindings.find(grantId);
  const sessionId = typeof binding?.sessionId === "string" ? binding.sessionId : null;
  if (!sessionId) return false;
  const session = await db.session.findUnique({
    where: { id: sessionId },
    select: { userId: true, revokedAt: true, expiresAt: true, user: { select: { status: true } } },
  });
  return Boolean(
    session &&
    session.userId === subject &&
    !session.revokedAt &&
    session.expiresAt > new Date() &&
    session.user.status === "ACTIVE",
  );
}

function readSessionCookie(req: IncomingMessage, name: string): string | undefined {
  for (const entry of (req.headers.cookie ?? "").split(";")) {
    const [key, value] = entry.trim().split("=");
    if (key === name) return value;
  }
  return undefined;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Minimal self-contained status page for the IdP origin (no scripts, no external assets). */
function page(title: string, message: string, portalOrigin: string): string {
  return `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · HsuLab</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;grid-template-rows:auto 1fr auto;padding:clamp(20px,4vw,56px);background:#0b0d0b radial-gradient(60vmax 42vmax at 80% 38%,#d1fa5514,transparent 60%);color:#ecebe5;font:15px/1.8 -apple-system,BlinkMacSystemFont,"PingFang TC","Noto Sans TC",system-ui,sans-serif}header,footer{font:500 12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.14em;color:#9aa093}header{display:flex;justify-content:space-between}header b{color:#ecebe5;font:800 18px/1 "Arial Narrow",system-ui,sans-serif;letter-spacing:.08em}main{align-self:center;max-width:40rem}.code{margin:0;color:#ecebe5;font:900 clamp(96px,18vw,220px)/.85 "Arial Narrow","Helvetica Neue",system-ui,sans-serif;letter-spacing:-.03em}.code i{font-style:normal;color:#d1fa55}h1{margin:28px 0 10px;font-size:clamp(24px,3vw,38px);line-height:1.25}p{margin:0;color:#b9beb2}a{display:inline-flex;gap:12px;align-items:center;margin-top:30px;min-height:48px;padding:0 22px;border-radius:999px;background:#d1fa55;color:#0b0d0b;font-weight:600;text-decoration:none}a:focus-visible{outline:3px solid #a2e235;outline-offset:4px}</style><header><b>HSULAB</b><span>SSO / STATUS</span></header><main><p class="code" aria-hidden="true">SSO<i>.</i></p><h1>${title}</h1><p>${message}</p><a href="${escapeHtml(portalOrigin)}/">回到單一入口 <span aria-hidden="true">↗</span></a></main><footer>HsuLab Identity</footer></html>`;
}

function respond(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
  });
  res.end(html);
}

export function createOidcServer(config: Config, db: Db) {
  const bindings = oidcAdapter(
    db,
    Buffer.from(required(config.OIDC_STORAGE_KEY, "OIDC_STORAGE_KEY"), "base64"),
  )("CentralSessionBinding");
  const provider = createOidcProvider(config, db);
  const issuer = new URL(required(config.OIDC_ISSUER, "OIDC_ISSUER"));
  const callback = provider.callback();
  return createServer(async (req, res) => {
    const path = req.url ?? "/";
    if (path.split("?")[0] === "/api/v1/member-directory")
      return serveMemberDirectory(req, res, provider, db, config.WEBSITE_DIRECTORY_CLIENT_ID);
    if (!/^\/interaction\/[A-Za-z0-9_-]+$/.test(path)) return callback(req, res);
    if (req.method !== "GET" && req.method !== "POST")
      return respond(res, 405, page("無法完成登入", "不支援的請求方式。", config.PUBLIC_ORIGIN));
    try {
      const details = await provider.interactionDetails(req, res);
      const clientId = details.params.client_id;
      if (typeof clientId !== "string")
        return respond(
          res,
          400,
          page("無法完成登入", "登入要求無效，請返回原應用重新開始。", config.PUBLIC_ORIGIN),
        );
      const app = await db.application.findUnique({
        where: { oidcClientId: clientId },
        include: { roles: { include: { role: true } } },
      });
      if (!app || !app.enabled || app.type !== "OIDC")
        return respond(
          res,
          403,
          page("應用暫停使用", "這個應用目前未開放單一登入，請聯絡管理員。", config.PUBLIC_ORIGIN),
        );
      const token = readSessionCookie(req, sessionCookieName(config.PUBLIC_ORIGIN));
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
        const returnTo = `${issuer.origin}${path}`;
        res.writeHead(303, {
          location: `${config.PUBLIC_ORIGIN}/login?returnTo=${encodeURIComponent(returnTo)}`,
          "cache-control": "no-store",
        });
        return res.end();
      }
      const userRoles = new Set(session.user.roles.map((row) => row.role.key));
      if (!app.roles.some((rule) => userRoles.has(rule.role.key)))
        return respond(
          res,
          403,
          page(
            "無法前往此應用",
            `你的帳號沒有 ${escapeHtml(app.name)} 的使用權限。請聯絡管理員，或回到單一入口選擇其他應用。`,
            config.PUBLIC_ORIGIN,
          ),
        );
      // Registered first-party apps: a valid central session with an app role completes the
      // login and consent prompts in one server-side step (no confirmation page). POST stays
      // accepted for older pages, with the same-origin check.
      if (req.method === "POST" && req.headers.origin !== issuer.origin)
        return respond(
          res,
          403,
          page("無法完成登入", "請返回原應用重新開始登入。", config.PUBLIC_ORIGIN),
        );
      const result: InteractionResults = {};
      if (details.prompt.name === "login")
        result.login = {
          accountId: session.userId,
          amr: [session.authMethod.toLowerCase()],
          ts: Math.floor(session.verifiedAt.getTime() / 1000),
          remember: false,
        };
      else if (details.session?.accountId !== session.userId)
        return respond(
          res,
          400,
          page("無法完成登入", "登入狀態已變更，請返回原應用重新登入。", config.PUBLIC_ORIGIN),
        );
      if (details.prompt.name === "login" || details.prompt.name === "consent") {
        const grant = details.grantId
          ? await provider.Grant.find(details.grantId)
          : new provider.Grant({ accountId: session.userId, clientId });
        if (!grant || grant.accountId !== session.userId || grant.clientId !== clientId)
          return respond(
            res,
            400,
            page("無法完成登入", "授權資料無效，請返回原應用重新登入。", config.PUBLIC_ORIGIN),
          );
        grant.addOIDCScope(
          typeof details.params.scope === "string" ? details.params.scope : "openid",
        );
        const grantId = await grant.save();
        result.consent = { grantId };
        await bindings.upsert(grantId, { grantId, sessionId: session.id }, CENTRAL_BINDING_SECONDS);
        await provider.interactionFinished(req, res, result, { mergeWithLastSubmission: false });
        return;
      }
      return respond(
        res,
        400,
        page("無法完成登入", "不支援的登入步驟，請返回原應用重新開始。", config.PUBLIC_ORIGIN),
      );
    } catch {
      return respond(
        res,
        400,
        page(
          "登入連結已失效",
          "這個登入步驟已完成或已過期（例如重新整理、返回上一頁或停留太久）。請回到原本的應用重新登入；若已登入，直接重新開啟應用即可。",
          config.PUBLIC_ORIGIN,
        ),
      );
    }
  });
}
