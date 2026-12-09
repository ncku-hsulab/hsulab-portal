import { isLocalTestHost } from "./support/local-db.ts";
import { freePort } from "./support/free-port.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createApp } from "../src/app.ts";
import { createOidcServer } from "../src/idp/oidc.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";

// Its own database: the sign-in page names the app a validated returnTo continues to.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_destination_test";
const issuer = "https://portal.hsulab.test";
const port = await freePort();
const transport = `http://127.0.0.1:${port}`;
const redirect = "https://coder.hsulab.test/callback";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const client = (id: string) => ({
  client_id: id,
  redirect_uris: [redirect],
  token_endpoint_auth_method: "client_secret_basic",
  client_secret: randomBytes(32).toString("hex"),
  id_token_signed_response_alg: "ES256",
  grant_types: ["authorization_code"],
  response_types: ["code"],
});
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: issuer,
  OIDC_ISSUER: issuer,
  OIDC_PORT: String(port),
  TRUST_PROXY: "true",
  TRUSTED_PROXY_IPS: "127.0.0.1",
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({
    keys: [{ ...privateKey.export({ format: "jwk" }), kid: "destination-key" }],
  }),
  OIDC_CLIENTS_JSON: JSON.stringify([client("coder"), client("paused")]),
});
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0 || (await db.application.count()) !== 0)
  throw new Error("Destination database must be empty");
const api = createApp({
  db,
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
  iconStorage: null,
});
const oidc = createOidcServer(config, db);
await new Promise<void>((resolve) => oidc.listen(port, "127.0.0.1", resolve));

const app = (slug: string, data: { name: string; type: "OIDC" | "SAML"; enabled?: boolean }) =>
  db.application.create({
    data: {
      slug,
      category: "Test",
      url: `https://${slug}.hsulab.test/`,
      enabled: true,
      ...data,
      ...(data.type === "OIDC" ? { oidcClientId: slug } : {}),
    },
  });

/** The sign-in URL an OIDC client's authorization request lands on, for a signed-out visitor. */
async function interactionFor(clientId: string): Promise<string> {
  const start = new URL("/auth", issuer);
  for (const [name, value] of Object.entries({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid",
    state: "destination-state",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
  }))
    start.searchParams.set(name, value);
  let current = start.href;
  const cookies: string[] = [];
  for (let step = 0; step < 6; step++) {
    const url = new URL(current);
    if (url.pathname === "/login") return url.searchParams.get("returnTo") ?? "";
    const response = await fetch(`${transport}${url.pathname}${url.search}`, {
      redirect: "manual",
      headers: {
        "x-forwarded-proto": "https",
        "x-forwarded-host": url.host,
        cookie: cookies.join("; "),
      },
    });
    for (const entry of response.headers.getSetCookie()) cookies.push(entry.split(";")[0] ?? "");
    current = new URL(response.headers.get("location") ?? "", current).href;
  }
  throw new Error("the interaction never asked for sign-in");
}

const lookup = async (returnTo: string, through = api) => {
  const response = await through.request(
    `/api/v1/auth/destination?${new URLSearchParams({ returnTo })}`,
  );
  return { status: response.status, body: (await response.json()) as unknown };
};
const named = (name: string | null) => ({ status: 200, body: { name, icon: false } });

try {
  const coder = await app("coder", { name: "Coder", type: "OIDC" });
  await app("paused", { name: "Paused app", type: "OIDC", enabled: false });
  await app("wiki-sp", { name: "Lab wiki", type: "SAML" });
  await app("old-sp", { name: "Old wiki", type: "SAML", enabled: false });

  // OIDC: the provider's own pending interaction names its client's app.
  const interaction = await interactionFor("coder");
  assert.match(interaction, /^https:\/\/portal\.hsulab\.test\/interaction\/[A-Za-z0-9_-]+$/);
  assert.deepEqual(await lookup(interaction), named("Coder"));
  // An unknown interaction, and one whose client is disabled, are not named.
  assert.deepEqual(await lookup(`${issuer}/interaction/not-a-real-uid`), named(null));
  await db.application.update({ where: { id: coder.id }, data: { enabled: false } });
  assert.deepEqual(await lookup(interaction), named(null));
  await db.application.update({ where: { id: coder.id }, data: { enabled: true } });

  // SAML: the SP slug names its app; a disabled one does not.
  const saml = (slug: string) =>
    `${issuer}/sso/${slug}?SAMLRequest=abc&SigAlg=rsa-sha256&Signature=sig`;
  assert.deepEqual(await lookup(saml("wiki-sp")), named("Lab wiki"));
  assert.deepEqual(await lookup(saml("old-sp")), named(null));
  assert.deepEqual(await lookup(saml("no-such-sp")), named(null));
  // Continuation rules are applied again: missing parameters are refused.
  assert.deepEqual(await lookup(`${issuer}/sso/wiki-sp?SAMLRequest=abc`), named(null));

  // Gateway: the route's entry, only while the page to return to is on its host.
  const routeApp = await db.application.create({
    data: {
      slug: "route-grafana",
      name: "Grafana",
      category: "Test",
      type: "FORWARD_AUTH",
      url: "https://grafana.apps.hsulab.test/",
      enabled: true,
    },
  });
  const route = await db.appRoute.create({
    data: {
      hostnameLabel: "grafana",
      ingress: "WAN",
      upstreamScheme: "http",
      upstreamHost: "10.0.0.5",
      upstreamPort: 3000,
      applicationId: routeApp.id,
    },
  });
  const gateway = (returnTo: string, id = route.id) => {
    const url = new URL("/api/v1/gateway/authorize", issuer);
    url.searchParams.set("route", id);
    url.searchParams.set("returnTo", returnTo);
    url.searchParams.set("state", "s".repeat(43));
    return url.href;
  };
  assert.deepEqual(await lookup(gateway("https://grafana.apps.hsulab.test/d/1")), named("Grafana"));
  assert.deepEqual(await lookup(gateway("https://evil.example.org/")), named(null));
  assert.deepEqual(
    await lookup(
      gateway("https://grafana.apps.hsulab.test/", "11111111-2222-4333-8444-555555555555"),
    ),
    named(null),
  );
  await db.appRoute.update({ where: { id: route.id }, data: { enabled: false } });
  assert.deepEqual(await lookup(gateway("https://grafana.apps.hsulab.test/")), named(null));
  await db.appRoute.update({ where: { id: route.id }, data: { enabled: true } });

  // An OIDC client that is a route's sign-in client is listed (and named) as the route.
  await db.appRoute.update({ where: { id: route.id }, data: { ssoApplicationId: coder.id } });
  assert.deepEqual(await lookup(interaction), named("Grafana"));

  // Anything that is not a trusted continuation is never looked up.
  for (const raw of [
    "https://evil.example.org/interaction/abc",
    "//evil.example.org/interaction/abc",
    "/\\evil.example.org",
    "javascript:alert(1)",
  ])
    assert.deepEqual(await lookup(raw), named(null));

  // The response says nothing else (no host, client id or route).
  const body = (await lookup(interaction)).body as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ["icon", "name"]);
  const icon = await api.request(
    `/api/v1/auth/destination/icon?${new URLSearchParams({ returnTo: interaction })}`,
  );
  assert.equal(icon.status, 404, "an app without an icon has none to serve");

  // Rate-limited per visitor address like the other sign-in endpoints (app.request has no
  // socket, so every request here comes from the same "direct" visitor). The count is shared
  // by every replica, so another app instance continues it; start from a clean window.
  await db.rateLimitBucket.deleteMany({});
  const fresh = createApp({
    db,
    config,
    mailer: { async sendCode() {}, async sendNotice() {} },
    iconStorage: null,
  });
  let limited = 0;
  for (let index = 0; index < 70; index++)
    if ((await lookup(saml("wiki-sp"), fresh)).status === 429) limited++;
  assert.equal(limited, 10);
  console.log("sign-in destination: ok");
} finally {
  await new Promise((resolve) => oidc.close(resolve));
  await db.$disconnect();
}
