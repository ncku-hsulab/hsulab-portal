import { legacySettings, prepareSettings } from "../src/features/application-sso/settings.ts";
import { isLocalTestHost } from "./support/local-db.ts";
import { freePort } from "./support/free-port.ts";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { importJWK, jwtVerify } from "jose";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { createApp } from "../src/app.ts";
import { createOidcServer } from "../src/idp/oidc.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
if (databaseUrl.pathname !== "/portal_oidc_flow_test")
  throw new Error("Use the dedicated portal_oidc_flow_test database");
// Exercise production HTTPS cookies behind the same trusted TLS-offloading proxy boundary.
const issuer = "https://portal.hsulab.test";
const port = await freePort();
const transportOrigin = `http://127.0.0.1:${port}`;
const redirect = "http://127.0.0.1:5173/auth/callback";
const clientSecret = randomBytes(32).toString("hex");
const clientAuth = `Basic ${Buffer.from(`flow-client:${clientSecret}`).toString("base64")}`;
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const key = { ...privateKey.export({ format: "jwk" }), kid: "local-flow-key" };
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  // Its own dashboard origin on the issuer's host: host-only sessions must share it.
  PUBLIC_ORIGIN: issuer,
  OIDC_ISSUER: issuer,
  OIDC_PORT: String(port),
  TRUST_PROXY: "true",
  TRUSTED_PROXY_IPS: "127.0.0.1",
  WEBSITE_DIRECTORY_CLIENT_ID: "flow-client",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({ keys: [key] }),
  OIDC_CLIENTS_JSON: JSON.stringify([
    {
      client_id: "flow-client",
      redirect_uris: [redirect],
      post_logout_redirect_uris: ["http://127.0.0.1:5173/"],
      token_endpoint_auth_method: "client_secret_basic",
      client_secret: clientSecret,
      id_token_signed_response_alg: "ES256",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  ]),
});
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("OIDC flow database must be empty");
if ((await db.application.count()) !== 0 || (await db.oidcArtifact.count()) !== 0)
  throw new Error("OIDC flow database must contain no previous app or token fixtures");
const role = await db.role.upsert({
  where: { key: "website:admin" },
  update: {},
  create: { key: "website:admin", label: "Website administrator" },
});
const editor = await db.role.upsert({
  where: { key: "website:editor" },
  update: {},
  create: { key: "website:editor", label: "Website editor" },
});
const platformAdmin = await db.role.upsert({
  where: { key: "admin" },
  update: {},
  create: { key: "admin", label: "Administrator" },
});
const user = await db.user.create({
  data: {
    username: "flow-user",
    email: "flow@hsulab.test",
    displayName: "OIDC Flow",
    status: "ACTIVE",
    emailVerifiedAt: new Date(),
    roles: { create: [{ roleId: role.id }, { roleId: platformAdmin.id }] },
  },
});
await db.application.create({
  data: {
    slug: "flow-app",
    name: "Flow app",
    category: "Test",
    type: "OIDC",
    url: redirect,
    oidcClientId: "flow-client",
    enabled: true,
    roles: { create: [{ roleId: role.id }, { roleId: editor.id }] },
  },
});
const centralToken = sessionToken();
await db.session.create({
  data: {
    factor: "PASSKEY",
    userId: user.id,
    tokenHash: sessionDigest(centralToken),
    authMethod: "PASSKEY",
    expiresAt: new Date(Date.now() + 600_000),
  },
});
const server = createOidcServer(config, db);
await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
const cookies = new Map([
  [sessionCookieName(config.PUBLIC_ORIGIN), { value: centralToken, path: "/" }],
]);

async function request(target: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  const url = new URL(target);
  assert.equal(url.origin, issuer, "requests stay on the configured issuer");
  headers.set("x-forwarded-proto", "https");
  headers.set("x-forwarded-host", url.host);
  headers.set(
    "Cookie",
    [...cookies]
      .filter(
        ([, cookie]) =>
          url.pathname === cookie.path ||
          url.pathname.startsWith(cookie.path.endsWith("/") ? cookie.path : `${cookie.path}/`),
      )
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
    if (index < 0) continue;
    const name = pair.slice(0, index);
    const path = /;\s*Path=([^;]+)/i.exec(entry)?.[1] ?? "/";
    assert.match(entry, /;\s*Secure(?:;|$)/i, "HTTPS OIDC cookies require Secure");
    assert.match(entry, /;\s*HttpOnly(?:;|$)/i, "OIDC cookies require HttpOnly");
    assert.doesNotMatch(entry, /;\s*Domain=/i, "OIDC cookies stay host-only");
    if (name.startsWith("__Host-"))
      assert.equal(path, "/", "browsers reject __Host- cookies with a scoped path");
    if (/Max-Age=0/i.test(entry)) cookies.delete(name);
    else cookies.set(name, { value: pair.slice(index + 1), path });
  }
  return response;
}

async function authorizationCode(start: string): Promise<string> {
  let current = start;
  for (let step = 0; step < 12; step++) {
    const response = await request(current);
    if ([302, 303].includes(response.status)) {
      const next = new URL(response.headers.get("location") ?? "", current).href;
      if (next.startsWith(redirect)) {
        const code = new URL(next).searchParams.get("code");
        assert.ok(code, "authorization code was not issued");
        return code;
      }
      current = next;
      continue;
    }
    assert.ok(
      !(response.status === 200 && current.includes("/interaction/")),
      "interaction must not render a confirmation page",
    );
    throw new Error(`Authorization step ${step}: ${response.status}`);
  }
  throw new Error("authorization code was not issued");
}

try {
  const discovery = await request(`${issuer}/.well-known/openid-configuration`);
  assert.equal(discovery.status, 200);
  const metadata = (await discovery.json()) as Record<string, string>;
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorize = new URL(metadata.authorization_endpoint ?? "");
  for (const [name, value] of Object.entries({
    client_id: "flow-client",
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid email roles",
    state: "local-flow-state",
    code_challenge: challenge,
    code_challenge_method: "S256",
  }))
    authorize.searchParams.set(name, value);
  const exchangeCode = (code: string, codeVerifier = verifier) =>
    request(metadata.token_endpoint ?? "", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: clientAuth },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirect,
        code_verifier: codeVerifier,
      }),
    });
  const choose = new URL(authorize);
  choose.searchParams.set("prompt", "select_account");
  const select = async () => {
    const response = await request(choose.href);
    const url = new URL(response.headers.get("location")!, issuer);
    assert.match(url.pathname, /^\/interaction\//);
    return url.href;
  };
  const confirm = (url: string, credential: string) =>
    request(url, {
      method: "POST",
      headers: { origin: issuer },
      body: new URLSearchParams({ credential }),
    });
  const selection = await select();
  assert.match(await (await request(selection)).text(), /@flow-user/);
  assert.equal((await confirm(selection, "wrong-account")).status, 400);
  const accepted = await confirm(selection, user.username);
  assert.equal(accepted.status, 303);
  assert.equal(
    (
      await exchangeCode(
        await authorizationCode(new URL(accepted.headers.get("location")!, issuer).href),
      )
    ).status,
    200,
  );
  const protectedApp = await db.application.findUniqueOrThrow({
    where: { oidcClientId: "flow-client" },
  });
  const settings = legacySettings(config, protectedApp);
  assert.ok(settings?.type === "OIDC");
  const policy = await db.applicationSso.create({
    data: {
      applicationId: protectedApp.id,
      ...(await prepareSettings(
        config,
        protectedApp,
        { ...settings, freshStrongAuth: true },
        null,
      )),
    },
  });
  assert.deepEqual((await prepareSettings(config, protectedApp, settings, policy)).settings, {
    ...settings,
    freshStrongAuth: true,
  });
  assert.deepEqual(
    (await prepareSettings(config, protectedApp, { ...settings, freshStrongAuth: false }, policy))
      .settings,
    { ...settings, freshStrongAuth: false },
  );
  try {
    const fresh = await select();
    const step = await request(fresh);
    const target = new URL(step.headers.get("location")!, issuer);
    assert.equal(target.pathname, "/reauth");
    assert.equal(target.searchParams.get("strong"), "1");
    assert.equal(target.searchParams.get("fresh"), "1");
    assert.equal(target.searchParams.get("returnTo"), fresh);
    await db.session.update({
      where: { tokenHash: sessionDigest(centralToken) },
      data: { verifiedAt: new Date(), factor: "EMAIL" },
    });
    const denied = await confirm(fresh, user.username);
    assert.equal(new URL(denied.headers.get("location")!, issuer).pathname, "/reauth");
    await db.session.update({
      where: { tokenHash: sessionDigest(centralToken) },
      data: { verifiedAt: new Date(), factor: "PASSKEY" },
    });
    assert.match(await (await request(fresh)).text(), /@flow-user/);
    const done = await confirm(fresh, user.username);
    assert.equal(
      (
        await exchangeCode(
          await authorizationCode(new URL(done.headers.get("location")!, issuer).href),
        )
      ).status,
      200,
    );
  } finally {
    await db.applicationSso.delete({ where: { applicationId: protectedApp.id } });
  }
  const tokenResponse = await exchangeCode(await authorizationCode(authorize.href));
  const tokens = (await tokenResponse.json()) as Record<string, string>;
  assert.equal(tokenResponse.status, 200, JSON.stringify(tokens));
  assert.ok(tokens.id_token && tokens.access_token && tokens.refresh_token);
  const refresh = () =>
    request(metadata.token_endpoint ?? "", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: clientAuth },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token!,
      }),
    });
  const userInfo = (token: string) =>
    request(metadata.userinfo_endpoint ?? "", { headers: { Authorization: `Bearer ${token}` } });
  const { d: _privatePart, ...publicJwk } = key;
  const verified = await jwtVerify(tokens.id_token, await importJWK(publicJwk, "ES256"), {
    issuer,
    audience: "flow-client",
    algorithms: ["ES256"],
  });
  assert.equal(verified.payload.sub, user.id);
  const profile = await request(metadata.userinfo_endpoint ?? "", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  assert.equal(profile.status, 200);
  const info = (await profile.json()) as {
    sub: string;
    email: string;
    email_verified: boolean;
    hsulab_roles: string[];
  };
  assert.equal(info.sub, user.id);
  assert.equal(info.email, user.email);
  assert.equal(info.email_verified, true);
  await db.user.update({
    where: { id: user.id },
    data: { email: "updated-flow@hsulab.test", emailVerifiedAt: new Date() },
  });
  const updatedInfo = (await (await userInfo(tokens.access_token)).json()) as {
    sub: string;
    email: string;
    email_verified: boolean;
  };
  assert.equal(updatedInfo.sub, user.id);
  assert.equal(
    updatedInfo.email,
    "updated-flow@hsulab.test",
    "UserInfo reads the current central verified address",
  );
  assert.equal(updatedInfo.email_verified, true);
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: null } });
  assert.equal(
    ((await (await userInfo(tokens.access_token)).json()) as { email_verified: boolean })
      .email_verified,
    false,
  );
  await db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  assert.deepEqual(info.hsulab_roles, ["website:admin"], "central admin is not a website claim");
  const directory = () =>
    request(issuer + "/api/v1/member-directory?query=flow", {
      headers: { Authorization: "Bearer " + tokens.access_token },
    });
  assert.equal((await directory()).status, 200);
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: platformAdmin.id } });
  const api = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
  const denied = await api.request("/api/v1/admin/users", {
    headers: { Cookie: sessionCookieName(config.PUBLIC_ORIGIN) + "=" + centralToken },
  });
  assert.equal(denied.status, 403, "website admin never acquires Portal admin");
  assert.equal((await userInfo(tokens.access_token)).status, 200);
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: role.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: editor.id } });
  assert.deepEqual(
    ((await (await userInfo(tokens.access_token)).json()) as { hsulab_roles: string[] })
      .hsulab_roles,
    ["website:editor"],
  );
  assert.equal((await directory()).status, 403, "downgrade immediately denies member directory");
  await db.userRole.deleteMany({ where: { userId: user.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
  const renewed = await refresh();
  const renewedTokens = (await renewed.json()) as Record<string, string>;
  assert.equal(renewed.status, 200, JSON.stringify(renewedTokens));
  assert.ok(renewedTokens.access_token, "refresh issues a new access token");
  assert.equal((await userInfo(renewedTokens.access_token!)).status, 200);

  await db.user.update({ where: { id: user.id }, data: { status: "DISABLED" } });
  assert.equal(
    (await userInfo(tokens.access_token)).status,
    401,
    "disabled accounts lose UserInfo",
  );
  assert.equal((await refresh()).status, 400, "disabled accounts cannot refresh");
  await db.user.update({ where: { id: user.id }, data: { status: "ACTIVE" } });
  await db.userRole.deleteMany({ where: { userId: user.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: platformAdmin.id } });
  assert.equal((await userInfo(tokens.access_token)).status, 401, "removed roles lose UserInfo");
  assert.equal((await refresh()).status, 400, "removed roles cannot refresh");
  await db.userRole.deleteMany({ where: { userId: user.id } });
  await db.userRole.create({ data: { userId: user.id, roleId: role.id } });
  await db.application.update({ where: { slug: "flow-app" }, data: { enabled: false } });
  assert.equal((await userInfo(tokens.access_token)).status, 401, "disabled apps lose UserInfo");
  await db.application.update({ where: { slug: "flow-app" }, data: { enabled: true } });
  assert.equal((await userInfo(tokens.access_token)).status, 200, "restored access works again");

  await db.session.updateMany({
    where: { tokenHash: sessionDigest(centralToken) },
    data: { revokedAt: new Date() },
  });
  assert.equal(
    (await userInfo(tokens.access_token)).status,
    401,
    "central logout revokes issued access tokens",
  );
  assert.equal((await refresh()).status, 400, "central logout stops refresh");
  assert.equal((await directory()).status, 401, "central logout also revokes directory access");
  authorize.searchParams.set("state", "after-central-logout");
  let next = authorize.href;
  let returnedToLogin = false;
  for (let step = 0; step < 8; step++) {
    const response = await request(next);
    if (![302, 303].includes(response.status)) break;
    next = new URL(response.headers.get("location") ?? "", next).href;
    assert.ok(!next.startsWith(redirect), "revoked central sessions must not issue new codes");
    if (next.startsWith(`${config.PUBLIC_ORIGIN}/login`)) {
      returnedToLogin = true;
      break;
    }
  }
  assert.ok(returnedToLogin, "revoked central sessions must return to login");

  // Signing in again (e.g. after a role change revoked every session) keeps the browser's
  // OIDC cookie and grant; the reused grant must follow the new central session.
  const reloginToken = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(reloginToken),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  cookies.set(sessionCookieName(config.PUBLIC_ORIGIN), { value: reloginToken, path: "/" });
  authorize.searchParams.set("state", "after-central-relogin");
  const reloginResponse = await exchangeCode(await authorizationCode(authorize.href));
  const reloginTokens = (await reloginResponse.json()) as Record<string, string>;
  assert.equal(reloginResponse.status, 200, JSON.stringify(reloginTokens));
  assert.equal(
    (await userInfo(reloginTokens.access_token!)).status,
    200,
    "a new central login restores app sign-in with the same browser",
  );
  assert.equal(
    (await userInfo(tokens.access_token)).status,
    401,
    "tokens of the revoked session stay revoked",
  );

  // RP-initiated logout from the app ends the central session as well ("log out everywhere").
  const endSession = new URL(metadata.end_session_endpoint ?? "");
  endSession.searchParams.set("client_id", "flow-client");
  endSession.searchParams.set("post_logout_redirect_uri", "http://127.0.0.1:5173/");
  const logoutPage = await request(endSession.href);
  assert.equal(logoutPage.status, 200);
  const logoutHtml = await logoutPage.text();
  const nonce = /script-src 'nonce-([^']+)'/.exec(
    logoutPage.headers.get("content-security-policy") ?? "",
  )?.[1];
  assert.ok(nonce && logoutHtml.includes(`nonce="${nonce}"`), "auto-submit runs under its nonce");
  assert.match(
    logoutPage.headers.get("content-security-policy") ?? "",
    /form-action 'self' http:\/\/127\.0\.0\.1:5173;/,
    "the redirect back to the app is allowed after the form POST",
  );
  const action = /<form id="op.logoutForm" method="post" action="([^"]+)"/.exec(logoutHtml)?.[1];
  const xsrf = /name="xsrf" value="([^"]+)"/.exec(logoutHtml)?.[1];
  assert.ok(action && xsrf && logoutHtml.includes('name="logout" value="yes"'));
  const confirmed = await request(new URL(action, issuer).href, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: issuer },
    body: new URLSearchParams({ xsrf, logout: "yes" }),
  });
  assert.equal(confirmed.status, 303);
  assert.equal(confirmed.headers.get("location"), "http://127.0.0.1:5173/");
  assert.ok(
    !cookies.has(sessionCookieName(config.PUBLIC_ORIGIN)),
    "logout clears the central session cookie",
  );
  const ended = await db.session.findUnique({ where: { tokenHash: sessionDigest(reloginToken) } });
  assert.ok(ended?.revokedAt, "logout from an app ends the central session");
  // A repeated confirmation (a resubmitted form, the back button) finds the logout already done:
  // it reads as signed out, not as the sign-in error, and changes nothing again. A browser's
  // form POST accepts HTML, which is what oidc-provider needs to render the page (without it, it
  // answers with its JSON error).
  const repeated = await request(new URL(action, issuer).href, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "text/html",
      Origin: issuer,
    },
    body: new URLSearchParams({ xsrf, logout: "yes" }),
  });
  assert.equal(repeated.status, 200);
  const repeatedHtml = await repeated.text();
  assert.match(repeatedHtml, /已登出/);
  assert.doesNotMatch(repeatedHtml, /登入無法完成/);
  assert.equal(
    (await userInfo(reloginTokens.access_token!)).status,
    401,
    "logout revokes the app's tokens",
  );

  // A new central login and OIDC cookie isolate the replay test from the preceding grant.
  const freshToken = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(freshToken),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  cookies.clear();
  cookies.set(sessionCookieName(config.PUBLIC_ORIGIN), { value: freshToken, path: "/" });
  authorize.searchParams.set("state", "concurrent-code-exchange");
  const raceCode = await authorizationCode(authorize.href);
  assert.equal((await exchangeCode(raceCode, randomBytes(32).toString("base64url"))).status, 400);
  const exchanges = await Promise.all([exchangeCode(raceCode), exchangeCode(raceCode)]);
  assert.deepEqual(
    exchanges.map((response) => response.status).sort(),
    [200, 400],
    "one authorization code issues tokens only once",
  );
  const rejected = exchanges.find((response) => response.status === 400)!;
  assert.equal((await rejected.json()).error, "invalid_grant");
  const replay = await exchangeCode(raceCode);
  assert.equal(replay.status, 400);
  assert.equal((await replay.json()).error, "invalid_grant");

  // Apps owned by a non-administrator see only the roles that admit someone to them.
  // (Replaying a code revokes its grant, so this takes a fresh authorization.)
  authorize.searchParams.set("state", "member-owned-claims");
  const issued = (await (await exchangeCode(await authorizationCode(authorize.href))).json()) as {
    access_token: string;
  };
  const memberRole = await db.role.upsert({
    where: { key: "member" },
    update: {},
    create: { key: "member", label: "Member" },
  });
  const owner = await db.user.create({
    data: {
      username: "flow-owner",
      email: "owner@hsulab.test",
      displayName: "Owner",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: [{ roleId: memberRole.id }] },
    },
  });
  await db.userRole.deleteMany({ where: { userId: user.id } });
  await db.userRole.createMany({
    data: [
      { userId: user.id, roleId: role.id },
      { userId: user.id, roleId: editor.id },
    ],
  });
  const claimedRoles = async () =>
    (
      (await (await userInfo(issued.access_token)).json()) as { hsulab_roles: string[] }
    ).hsulab_roles.sort();
  assert.deepEqual(await claimedRoles(), ["website:admin", "website:editor"]);
  const app = await db.application.findUniqueOrThrow({ where: { slug: "flow-app" } });
  await db.applicationRole.deleteMany({ where: { applicationId: app.id, roleId: editor.id } });
  await db.application.update({
    where: { id: app.id },
    data: { ownerId: owner.id, ownerRoleId: null },
  });
  assert.deepEqual(
    await claimedRoles(),
    ["website:admin"],
    "member-owned apps get admitting roles",
  );
  await db.userRole.create({ data: { userId: owner.id, roleId: platformAdmin.id } });
  assert.deepEqual(
    await claimedRoles(),
    ["website:admin", "website:editor"],
    "administrator-owned apps keep the full list",
  );
  // Linked to an app route (one catalog entry), the client signs people in exactly as before,
  // and a member owner still limits the claims to the admitting roles.
  const routeApp = await db.application.create({
    data: {
      slug: "route-flow",
      name: "Flow route",
      category: "未分類",
      type: "FORWARD_AUTH",
      url: "https://flow.apps.hsulab.test/",
      enabled: true,
      anyAccount: true,
      // The route and its sign-in app share one owner: the route's.
      ownerId: owner.id,
    },
  });
  await db.appRoute.create({
    data: {
      hostnameLabel: "flow",
      upstreamScheme: "http",
      upstreamHost: "10.70.50.20",
      upstreamPort: 3000,
      memberRolesOnly: false,
      sourceAllowlist: [],
      applicationId: routeApp.id,
      ssoApplicationId: app.id,
    },
  });
  assert.deepEqual(
    await claimedRoles(),
    ["website:admin", "website:editor"],
    "a route-linked client keeps its claims",
  );
  await db.userRole.deleteMany({ where: { userId: owner.id, roleId: platformAdmin.id } });
  assert.deepEqual(
    await claimedRoles(),
    ["website:admin"],
    "a route-linked, member-owned client still gets admitting roles",
  );
  await db.appRoute.deleteMany({ where: { applicationId: routeApp.id } });
  await db.application.delete({ where: { id: routeApp.id } });
  // A sign-in app a member registered (not first-party) asks once before it learns who someone
  // is (2026-12-09): name, owner, what it gets; 允許 is remembered, 撤銷 ends its tokens at once.
  const centralCookie = () => {
    const name = sessionCookieName(config.PUBLIC_ORIGIN);
    return `${name}=${cookies.get(name)!.value}`;
  };
  const admin = (path: string, body?: object) =>
    api.request(`/api/v1${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: centralCookie(),
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  // Registering takes an administrator; the person signing in is one only for this.
  await db.userRole.create({ data: { userId: user.id, roleId: platformAdmin.id } });
  const createdApp = await admin("/admin/apps", {
    slug: "member-made",
    name: "Member made",
    category: "Test",
    type: "OIDC",
    url: "http://127.0.0.1:5173/",
    roles: ["website:admin"],
    protocolSettings: {
      type: "OIDC",
      redirectUris: [redirect],
      authMethod: "client_secret_basic",
      signingAlgorithm: "ES256",
      scopes: ["openid", "profile", "email"],
    },
  });
  assert.equal(createdApp.status, 201, await createdApp.clone().text());
  const memberApp = await db.application.findUniqueOrThrow({
    where: { id: ((await createdApp.json()) as { id: string }).id },
  });
  assert.equal((await admin(`/admin/apps/${memberApp.id}/enable`, {})).status, 200);
  const secret = (
    (await (await admin(`/admin/apps/${memberApp.id}/sso/secret`, { version: 1 })).json()) as {
      secret: string;
    }
  ).secret;
  await db.userRole.deleteMany({ where: { userId: user.id, roleId: platformAdmin.id } });
  await db.application.update({
    where: { id: memberApp.id },
    data: { ownerId: owner.id, ownerRoleId: null },
  });
  const memberAuthorize = new URL(authorize.href);
  memberAuthorize.searchParams.set("client_id", memberApp.oidcClientId!);
  memberAuthorize.searchParams.set("scope", "openid profile email");
  memberAuthorize.searchParams.set("state", "member-consent");
  const consentStep = async () => {
    let url = memberAuthorize.href;
    for (let step = 0; step < 12; step++) {
      const response = await request(url);
      if (![302, 303].includes(response.status)) {
        assert.equal(response.status, 200);
        return { url, html: await response.text() };
      }
      url = new URL(response.headers.get("location") ?? "", url).href;
      assert.ok(
        !url.startsWith(redirect),
        "a member app does not sign in before the person agrees",
      );
    }
    throw new Error("no consent page");
  };
  const consent = await consentStep();
  assert.match(consent.html, /登入 Member made/);
  assert.match(consent.html, /Owner 建立的應用/);
  assert.match(consent.html, /姓名與帳號名稱/);
  assert.match(consent.html, /<li>Email<\/li>/);
  const decide = (url: string, decision: string, origin = issuer) =>
    request(url, {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ decision }).toString(),
    });
  assert.equal((await decide(consent.url, "allow", "https://evil.example")).status, 403);
  assert.equal(await db.applicationConsent.count({ where: { userId: user.id } }), 0);
  const allowed = await decide(consent.url, "allow");
  assert.ok([302, 303].includes(allowed.status), String(allowed.status));
  const memberCode = await authorizationCode(
    new URL(allowed.headers.get("location")!, consent.url).href,
  );
  assert.equal(await db.applicationConsent.count({ where: { userId: user.id } }), 1);
  const memberTokens = (await (
    await request(metadata.token_endpoint ?? "", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${memberApp.oidcClientId}:${secret}`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: memberCode,
        redirect_uri: redirect,
        code_verifier: verifier,
      }),
    })
  ).json()) as { access_token: string };
  assert.ok(memberTokens.access_token);
  assert.equal((await userInfo(memberTokens.access_token)).status, 200);
  // Asked once: the next sign-in goes straight through.
  memberAuthorize.searchParams.set("state", "member-consent-again");
  await authorizationCode(memberAuthorize.href);
  // 帳號安全 › 授權的應用 lists it; 撤銷 ends its access and the next sign-in asks again.
  const listed = (await (await admin("/me/app-consents")).json()) as {
    applicationId: string;
    owner: string;
  }[];
  assert.deepEqual(
    listed.map((row) => [row.applicationId, row.owner]),
    [[memberApp.id, "Owner"]],
  );
  assert.equal((await admin(`/me/app-consents/${memberApp.id}/revoke`, {})).status, 200);
  assert.notEqual((await userInfo(memberTokens.access_token)).status, 200, "revoked: no claims");
  memberAuthorize.searchParams.set("state", "member-consent-third");
  assert.match((await consentStep()).html, /登入 Member made/);
  // 取消 ends the sign-in without remembering anything.
  const declined = await decide((await consentStep()).url, "deny");
  assert.ok([302, 303].includes(declined.status));
  assert.equal(await db.applicationConsent.count({ where: { userId: user.id } }), 0);
  await db.applicationSso.deleteMany({ where: { applicationId: memberApp.id } });
  await db.application.delete({ where: { id: memberApp.id } });
  // Back to the lab's (the admin role) before the owner goes.
  await db.application.update({ where: { id: app.id }, data: { ownerId: null } });
  await db.user.delete({ where: { id: owner.id } });
  process.stdout.write(
    "OIDC code + PKCE, ID token, UserInfo and refresh verified; central logout, account, role and app revocation deny UserInfo and refresh; concurrent code exchange and replay issue tokens only once.\n",
  );
} finally {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await db.oidcArtifact.deleteMany();
  await db.applicationConsent.deleteMany({ where: { userId: user.id } });
  await db.application.deleteMany({ where: { oidcClientId: "flow-client" } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
