import { isLocalTestHost } from "./support/local-db.ts";
import { freePort } from "./support/free-port.ts";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomInt, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { centralSessionBindings, createOidcProvider, createOidcServer } from "../src/idp/oidc.ts";
import { createAccessTokenResolver } from "../src/features/cli-access/tokens.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// CLI sessions as one resource (2026-12-09 decisions 1–2): the `connect` scope, lowering a session
// to it, revoking and listing CLI sessions, the machine label, and the website audience refusal.
// Runs against an isolated local database only.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_cli_sessions_test";
const issuer = "https://portal.hsulab.test";
const port = await freePort();
const transportOrigin = `http://127.0.0.1:${port}`;
const portalResource = `${issuer}/api`;
const websiteResource = "https://hsulab.test/api";
const webSecret = randomBytes(32).toString("hex");
const otherSecret = randomBytes(32).toString("hex");
const basic = (id: string, secret: string) =>
  `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const key = { ...privateKey.export({ format: "jwk" }), kid: "cli-flow-key" };
const confidential = (id: string, secret: string) => ({
  client_id: id,
  redirect_uris: [`https://${id}.hsulab.test/callback`],
  token_endpoint_auth_method: "client_secret_basic",
  client_secret: secret,
  id_token_signed_response_alg: "ES256",
  grant_types: ["authorization_code"],
  response_types: ["code"],
});
const config = readConfig({
  DATABASE_URL: databaseUrl.href,
  OTP_SECRET: randomBytes(32).toString("hex"),
  PUBLIC_ORIGIN: issuer,
  OIDC_ISSUER: issuer,
  OIDC_PORT: String(port),
  TRUST_PROXY: "true",
  TRUSTED_PROXY_IPS: "127.0.0.1",
  WEBSITE_DIRECTORY_CLIENT_ID: "web-client",
  WEBSITE_API_RESOURCE: websiteResource,
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({ keys: [key] }),
  OIDC_CLIENTS_JSON: JSON.stringify([
    confidential("web-client", webSecret),
    confidential("other-client", otherSecret),
  ]),
});
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0 || (await db.oidcArtifact.count()) !== 0)
  throw new Error("CLI flow database must be empty");
const provider = createOidcProvider(config, db);
const server = createOidcServer(config, db, provider);
const api = createApp({
  db,
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
  accessTokens: createAccessTokenResolver(provider, db, config, centralSessionBindings(config, db)),
});
await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));

const roles = Object.fromEntries(
  await Promise.all(
    ["member", "admin", "website:editor"].map(async (roleKey) => [
      roleKey,
      await db.role.upsert({
        where: { key: roleKey },
        update: {},
        create: { key: roleKey, label: roleKey },
      }),
    ]),
  ),
) as Record<string, { id: string }>;
for (const id of ["web-client", "other-client"])
  await db.application.create({
    data: {
      slug: id,
      name: id,
      category: "Test",
      type: "OIDC",
      url: `https://${id}.hsulab.test/`,
      oidcClientId: id,
      enabled: true,
      roles: { create: [{ roleId: roles.member!.id }] },
    },
  });
const user = await db.user.create({
  data: {
    username: "cli-user",
    email: "cli@hsulab.test",
    displayName: "CLI User",
    status: "ACTIVE",
    emailVerifiedAt: new Date(),
    roles: { create: [{ roleId: roles.member!.id }, { roleId: roles["website:editor"]!.id }] },
  },
});
const approvedAt = new Date(Date.now() - 3_600_000);
async function browserSession(options: { recoveryOnly?: boolean } = {}) {
  const token = sessionToken();
  const row = await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: approvedAt,
      recoveryOnly: options.recoveryOnly ?? false,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return { token, id: row.id };
}

type Tokens = { access_token: string; refresh_token: string; id_token: string };
const cookieName = sessionCookieName(config.PUBLIC_ORIGIN);
const jar = new Map<string, { value: string; path: string }>();
async function request(target: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  const url = new URL(target);
  assert.equal(url.origin, issuer, "requests stay on the configured issuer");
  headers.set("x-forwarded-proto", "https");
  headers.set("x-forwarded-host", url.host);
  headers.set(
    "Cookie",
    [...jar]
      .filter(([, cookie]) => url.pathname.startsWith(cookie.path))
      .map(([name, cookie]) => `${name}=${cookie.value}`)
      .join("; "),
  );
  const response = await fetch(`${transportOrigin}${url.pathname}${url.search}`, {
    ...options,
    headers,
    redirect: "manual",
  });
  for (const entry of response.headers.getSetCookie()) {
    const pair = entry.split(";")[0] ?? "";
    const index = pair.indexOf("=");
    const name = pair.slice(0, index);
    if (/Max-Age=0/i.test(entry)) jar.delete(name);
    else
      jar.set(name, {
        value: pair.slice(index + 1),
        path: /;\s*Path=([^;]+)/i.exec(entry)?.[1] ?? "/",
      });
  }
  return response;
}
const form = (body: Record<string, string | string[]>) => {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(body))
    for (const item of Array.isArray(value) ? value : [value]) params.append(name, item);
  return params;
};
const token = (body: Record<string, string | string[]>) =>
  request(`${issuer}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ client_id: "hsulab-cli", ...body }),
  });
const refresh = (refreshToken: string, resource?: string) =>
  token({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    ...(resource ? { resource } : {}),
  });
const bearer = (accessToken: string, path = "/api/v1/me", init: RequestInit = {}) =>
  api.request(path, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${accessToken}` },
  });
const introspect = (value: string, auth = basic("web-client", webSecret)) =>
  request(`${issuer}/token/introspection`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: auth },
    body: form({ token: value }),
  });

/** The loopback browser flow on a random port; resolves to the token response. */
/** What the confirmation step saw; the browser flow shows 核准 HsuLab CLI？ before anything. */
let lastConfirmation = {
  html: "",
  csp: "",
  crossSite: 0,
  sessionsBefore: 0,
  reauth: 0,
  handOver: "",
  handOverCsp: "",
};
type LoginOutcome = {
  status: number;
  tokens: Tokens | null;
  location: string | null;
  authorize: string;
  html?: string;
  verifier?: string;
};
/** The hand-over page's link to the loopback callback (its `data-continue` href). */
const continueHref = (html: string) =>
  (/data-continue href="([^"]+)"/.exec(html)?.[1] ?? "").replaceAll("&amp;", "&");
/**
 * `reauth` stands in for the dashboard's 確認是你本人 (the reauth API renews the browser
 * session's verifiedAt); when given, a redirect to /reauth runs it and follows returnTo.
 */
async function browserLogin(
  deviceName: string,
  decision: "approve" | "deny" = "approve",
  options: {
    maxAge?: string;
    reauth?: () => Promise<void>;
    /** Stop at the loopback callback without redeeming the code (a cancelled CLI). */
    exchange?: boolean;
    /** Reuse an earlier request's link (same PKCE challenge and state). */
    reuse?: string;
    /** The scope parameter (default: the full `hsulab login` scope). */
    scope?: string;
    /** The resource indicators to request (default: Portal and website). */
    resources?: string[];
    /** The enrolled machine the sign-in is for (`hsulab_machine_id`). */
    machineId?: string;
  } = {},
): Promise<LoginOutcome> {
  let reauthVisits = 0;
  const loopback = randomInt(20_000, 60_000);
  const redirect = options.reuse
    ? (new URL(options.reuse).searchParams.get("redirect_uri") ?? "")
    : `http://127.0.0.1:${loopback}/callback`;
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL(options.reuse ?? `${issuer}/auth`);
  if (!options.reuse) {
    for (const [name, value] of Object.entries({
      client_id: "hsulab-cli",
      redirect_uri: redirect,
      response_type: "code",
      scope: options.scope ?? "openid profile email roles offline_access",
      state: randomBytes(8).toString("hex"),
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      device_name: deviceName,
      ...(options.machineId === undefined ? {} : { hsulab_machine_id: options.machineId }),
      ...(options.maxAge === undefined ? {} : { max_age: options.maxAge }),
    }))
      authorize.searchParams.set(name, value);
    for (const resource of options.resources ?? [portalResource, websiteResource])
      authorize.searchParams.append("resource", resource);
  }
  let current = authorize.href;
  for (let step = 0; step < 10; step++) {
    let response = await request(current);
    if (response.status === 410)
      return {
        status: 410,
        tokens: null,
        location: null,
        authorize: authorize.href,
        html: await response.text(),
      };
    if (response.status === 200 && new URL(current).pathname.startsWith("/interaction/")) {
      const sessionsBefore = await db.session.count({
        where: { userAgent: { startsWith: "HsuLab CLI" } },
      });
      const html = await response.text();
      const decide = (origin: string) =>
        request(current, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: origin },
          body: form({ decision }),
        });
      const crossSite = (await decide("https://evil.test")).status;
      lastConfirmation = {
        html,
        csp: response.headers.get("content-security-policy") ?? "",
        crossSite,
        sessionsBefore,
        reauth: reauthVisits,
        handOver: "",
        handOverCsp: "",
      };
      response = await decide(issuer);
      if (response.status === 410)
        return {
          status: 410,
          tokens: null,
          location: null,
          authorize: authorize.href,
          html: await response.text(),
        };
    }
    let next = new URL(response.headers.get("location") ?? "", current).href;
    // The last step is the hand-over page, which links on to the loopback callback.
    if (response.status === 200 && new URL(current).pathname.startsWith("/auth/")) {
      lastConfirmation.handOver = await response.text();
      lastConfirmation.handOverCsp = response.headers.get("content-security-policy") ?? "";
      next = continueHref(lastConfirmation.handOver);
    } else if (![302, 303].includes(response.status))
      return { status: response.status, tokens: null, location: null, authorize: authorize.href };
    if (next.startsWith(redirect) && new URL(next).searchParams.get("error"))
      return { status: response.status, tokens: null, location: next, authorize: authorize.href };
    if (next.startsWith(redirect) && options.exchange === false)
      return { status: 200, tokens: null, location: next, authorize: authorize.href, verifier };
    if (next.startsWith(redirect)) {
      const code = new URL(next).searchParams.get("code");
      assert.ok(code);
      const issued = await token({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: verifier,
      });
      const tokens = (await issued.json()) as Tokens;
      assert.equal(issued.status, 200, JSON.stringify(tokens));
      return { status: 200, tokens, location: null, authorize: authorize.href };
    }
    if (next.startsWith(`${issuer}/reauth?`) && options.reauth) {
      reauthVisits++;
      await options.reauth();
      current = new URL(next).searchParams.get("returnTo") ?? "";
      assert.ok(current.startsWith(`${issuer}/interaction/`), "re-verification returns to it");
      continue;
    }
    if (
      !next.startsWith(issuer) ||
      next.startsWith(`${issuer}/login`) ||
      next.startsWith(`${issuer}/reauth`)
    )
      return { status: response.status, tokens: null, location: next, authorize: authorize.href };
    current = next;
  }
  throw new Error("no authorization code");
}

async function deviceAuthorization(deviceName: string, extra: Record<string, string> = {}) {
  const response = await request(`${issuer}/device/auth`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Forwarded-For": "203.0.113.7",
    },
    body: form({
      client_id: "hsulab-cli",
      scope: "openid profile email roles offline_access",
      resource: [portalResource, websiteResource],
      device_name: deviceName,
      ...extra,
    }),
  });
  const body = (await response.json()) as Record<string, string | number>;
  assert.equal(response.status, 200, JSON.stringify(body));
  return body as {
    device_code: string;
    user_code: string;
    verification_uri: string;
    verification_uri_complete: string;
    expires_in: number;
    interval: number;
  };
}
/** The confirmation page's anti-forgery value and code (shared by its two forms). */
const fields = (html: string) => ({
  xsrf: /name="xsrf" value="([^"]+)"/.exec(html)?.[1] ?? "",
  user_code: /name="user_code" value="([^"]+)"/.exec(html)?.[1] ?? "",
});
const post = (path: string, body: Record<string, string>, forwardedFor?: string) =>
  request(`${issuer}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: issuer,
      // Separate addresses keep the extra code entries below under the per-address limit.
      ...(forwardedFor ? { "X-Forwarded-For": forwardedFor } : {}),
    },
    body: form(body),
  });

type CliItem = {
  id: string;
  deviceLabel: string | null;
  scope: "full" | "connect";
  machineId: string | null;
  current: boolean;
};
const json = <T>(response: Response) => response.json() as Promise<T>;
const jsonBody = (value: unknown, method: "POST" | "PUT" = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});
const connectAudience = config.CONNECT_AUDIENCE;
/** The Portal API access token of a sign-in (its refresh names the Portal resource, as the CLI does). */
async function portalTokens(tokens: Tokens): Promise<Tokens> {
  const response = await refresh(tokens.refresh_token, portalResource);
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()) as Tokens;
}

try {
  const browser = await browserSession();
  jar.set(cookieName, { value: browser.token, path: "/" });

  // Full sign-ins (hsulab login) keep every power; the second one stays full for the checks below.
  const full = await portalTokens((await browserLogin("full laptop")).tokens!);
  const second = await portalTokens((await browserLogin("second laptop")).tokens!);
  const fullRow = await db.cliSession.findFirst({ where: { deviceLabel: "full laptop" } });
  assert.equal(fullRow?.scope, "FULL");
  assert.equal(fullRow?.machineId, null, "no machine named, none recorded");
  assert.ok(fullRow?.grantId, "the session records its OAuth grant");

  // A connect-only sign-in for the Portal API only: the `connect` scope and a machine label.
  const machine = randomUUID();
  const connectLogin = (
    await browserLogin("connect laptop", "approve", {
      scope: "openid connect offline_access",
      resources: [portalResource],
      machineId: machine,
    })
  ).tokens!;
  const connect = await portalTokens(connectLogin);
  const connectRow = await db.cliSession.findFirst({ where: { deviceLabel: "connect laptop" } });
  assert.equal(connectRow?.scope, "CONNECT");
  assert.equal(connectRow?.machineId, machine, "the enrolled machine is recorded as a label");
  const junk = await browserLogin("junk machine", "approve", {
    machineId: "not-a-uuid",
  });
  assert.equal(junk.status, 200);
  assert.equal(
    (await db.cliSession.findFirst({ where: { deviceLabel: "junk machine" } }))?.machineId,
    null,
    "a malformed machine id is dropped, never trusted",
  );

  // Route scope: a connect-only session reaches its own identity and Connect tokens, nothing else.
  assert.equal((await bearer(connect.access_token, "/api/v1/me")).status, 200);
  const refusedApps = await bearer(connect.access_token, "/api/v1/apps");
  assert.equal(refusedApps.status, 403);
  assert.equal(((await refusedApps.json()) as { error: string }).error, "insufficient_scope");
  assert.equal(
    (await bearer(connect.access_token, "/api/v1/me/cli-sessions")).status,
    403,
    "a connect-only sign-in cannot manage CLI sessions",
  );
  const minted = await bearer(
    connect.access_token,
    "/api/v1/me/connect-token",
    jsonBody({ resource: connectAudience }),
  );
  assert.notEqual(minted.status, 403, "the connect scope may ask for a Connect token");

  // The website audience is for full sessions only: a connect-only grant never gets it.
  const websiteAttempt = await refresh(connect.refresh_token, websiteResource);
  assert.equal(websiteAttempt.status, 400);

  // A personal API token never mints a Connect token (the route accepts browser and CLI only).
  const personal = await api.request("/api/v1/me/connect-token", {
    ...jsonBody({ resource: connectAudience }),
    headers: {
      "content-type": "application/json",
      authorization: "Bearer hsp_0123456789abcdef0123456789abcdef",
    },
  });
  assert.equal(personal.status, 403);
  assert.equal(((await personal.json()) as { error: string }).error, "api_token_not_allowed");

  // Listing: the second full session sees every sign-in of the person and marks its own.
  const listed = await bearer(second.access_token, "/api/v1/me/cli-sessions");
  assert.equal(listed.status, 200);
  const items = (await json<{ items: CliItem[] }>(listed)).items;
  const byLabel = (label: string) => items.find((item) => item.deviceLabel === label);
  assert.equal(byLabel("second laptop")?.current, true);
  assert.equal(byLabel("full laptop")?.current, false);
  assert.equal(byLabel("connect laptop")?.scope, "connect");
  assert.equal(byLabel("connect laptop")?.machineId, machine);
  assert.equal(byLabel("full laptop")?.scope, "full");
  const secondItem = byLabel("second laptop")!;
  const usedRow = await db.cliSession.findFirst({ where: { deviceLabel: "second laptop" } });
  assert.ok(usedRow?.lastUsedAt, "a bearer request records when the session was used");

  // Another person's sign-in is not found, and cannot be revoked or lowered.
  const other = await db.user.create({
    data: {
      username: "other-cli",
      email: "other-cli@hsulab.test",
      displayName: "Other CLI",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: [{ roleId: roles.member!.id }] },
    },
  });
  const otherSession = await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: other.id,
      tokenHash: sessionDigest(sessionToken()),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
      userAgent: "HsuLab CLI (other)",
    },
  });
  const otherRow = await db.cliSession.create({
    data: { sessionId: otherSession.id, userId: other.id, scope: "FULL", deviceLabel: "other" },
  });
  assert.equal(
    (
      await bearer(second.access_token, `/api/v1/me/cli-sessions/${otherRow.id}/revoke`, {
        method: "POST",
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await bearer(
        second.access_token,
        `/api/v1/me/cli-sessions/${otherRow.id}/scope`,
        jsonBody({ scope: "connect" }, "PUT"),
      )
    ).status,
    404,
  );
  assert.equal((await db.session.findUnique({ where: { id: otherSession.id } }))?.revokedAt, null);

  // Lowering is validated: only `connect` is accepted, so a connect-only sign-in can never be raised.
  assert.equal(
    (
      await bearer(
        second.access_token,
        `/api/v1/me/cli-sessions/${byLabel("full laptop")!.id}/scope`,
        jsonBody({ scope: "full" }, "PUT"),
      )
    ).status,
    400,
  );

  // Revoking a connect-only sign-in ends its access and refresh tokens at once.
  const connectItem = byLabel("connect laptop")!;
  const revoked = await bearer(
    second.access_token,
    `/api/v1/me/cli-sessions/${connectItem.id}/revoke`,
    {
      method: "POST",
    },
  );
  assert.equal(revoked.status, 200);
  assert.equal((await bearer(connect.access_token, "/api/v1/me")).status, 401);
  assert.equal((await refresh(connect.refresh_token, portalResource)).status, 400);
  const afterRevoke = (
    await json<{ items: CliItem[] }>(await bearer(second.access_token, "/api/v1/me/cli-sessions"))
  ).items;
  assert.equal(
    afterRevoke.some((item) => item.id === connectItem.id),
    false,
    "revoked sign-ins leave the list",
  );

  // Lowering a full sign-in takes effect on its next request, and cannot be undone from the CLI.
  const lowered = await bearer(
    second.access_token,
    `/api/v1/me/cli-sessions/${byLabel("full laptop")!.id}/scope`,
    jsonBody({ scope: "connect" }, "PUT"),
  );
  assert.equal(lowered.status, 200);
  assert.equal(((await lowered.json()) as CliItem).scope, "connect");
  assert.equal((await bearer(full.access_token, "/api/v1/apps")).status, 403, "lowered at once");
  assert.equal((await bearer(full.access_token, "/api/v1/me")).status, 200, "identity stays");
  assert.equal(
    (await db.cliSession.findFirst({ where: { deviceLabel: "full laptop" } }))?.scope,
    "CONNECT",
  );
  const again = await bearer(
    second.access_token,
    `/api/v1/me/cli-sessions/${byLabel("full laptop")!.id}/scope`,
    jsonBody({ scope: "connect" }, "PUT"),
  );
  assert.equal(again.status, 200, "lowering twice is a no-op");

  // Device flow: a connect-only request with a machine label, approved from the browser.
  jar.clear();
  jar.set(cookieName, { value: browser.token, path: "/" });
  const device = await deviceAuthorization("device connect", {
    scope: "openid connect offline_access",
    resource: portalResource,
    hsulab_machine_id: machine,
  });
  const deviceInput = await request(device.verification_uri_complete);
  const deviceXsrf = /name="xsrf" value="([^"]+)"/.exec(await deviceInput.text())?.[1] ?? "";
  const deviceConfirm = await post("/device", { xsrf: deviceXsrf, user_code: device.user_code });
  const deviceConfirmHtml = await deviceConfirm.text();
  assert.match(deviceConfirmHtml, /核准 HsuLab CLI？/);
  const approved = await post("/device", { ...fields(deviceConfirmHtml), confirm: "yes" });
  // Follow the interaction's redirects, as the device flow's browser does, until the page is shown.
  let next = new URL(approved.headers.get("location") ?? "", issuer).href;
  for (let step = 0; step < 6 && next.startsWith(issuer); step++) {
    const response = await request(next);
    if (response.status === 200) break;
    next = new URL(response.headers.get("location") ?? "", next).href;
  }
  const polled = await token({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: device.device_code,
  });
  assert.equal(polled.status, 200, await polled.clone().text());
  const deviceTokens = await portalTokens((await polled.json()) as Tokens);
  const deviceRow = await db.cliSession.findFirst({ where: { deviceLabel: "device connect" } });
  assert.equal(deviceRow?.scope, "CONNECT");
  assert.equal(deviceRow?.machineId, machine);
  assert.equal((await bearer(deviceTokens.access_token, "/api/v1/apps")).status, 403);
  assert.equal((await bearer(deviceTokens.access_token, "/api/v1/me")).status, 200);

  process.stdout.write(
    "CLI sessions verified: connect-only sign-ins (browser and device flow) reach only their own identity and Connect tokens, the website audience is refused, personal API tokens cannot mint Connect tokens, machine labels are validated, and listing, lowering and revoking act on own sign-ins only.\n",
  );
} finally {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await db.oidcArtifact.deleteMany();
  await db.auditEvent.deleteMany();
  await db.session.deleteMany();
  await db.application.deleteMany();
  await db.user.deleteMany();
  await db.$disconnect();
}
