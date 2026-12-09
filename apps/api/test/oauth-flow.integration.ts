import { isLocalTestHost } from "./support/local-db.ts";
// GitHub / Discord linking and sign-in against the local test database, with a fake provider.
// Run: node --env-file=.env.local apps/api/test/oauth-flow.integration.ts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import type { OAuthProvider, ProviderKey, ProviderProfile } from "../src/features/auth/oauth.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_oauth_flow_test";
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
});
const origin = "http://localhost:5174";
const db = createDb(databaseUrl.href);

// The provider account the next callback returns; the fake checks state like the real one.
let nextProfile: ProviderProfile = { id: "0", username: "none", twoFactor: false };
const fakeGitHub: OAuthProvider = {
  key: "github",
  async authorizationUrl(state) {
    return new URL(`https://github.test/authorize?state=${state}`);
  },
  async profileFromCallback(callback, expectedState) {
    if (callback.searchParams.get("state") !== expectedState) throw new Error("state");
    return nextProfile;
  },
};
const app = createApp({
  db,
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
  oauthProviders: new Map<ProviderKey, OAuthProvider>([["github", fakeGitHub]]),
});

const sessionCookie = sessionCookieName(config.PUBLIC_ORIGIN);
const suffix = randomUUID().slice(0, 8);
const githubId = `9${Date.now()}`;
const users: string[] = [];

async function member(
  name: string,
  factor: "PASSKEY" | "EMAIL" | "RECOVERY" = "PASSKEY",
  passkey = false,
) {
  const user = await db.user.create({
    data: {
      username: `oauth-${name}-${suffix}`,
      email: `oauth-${name}-${suffix}@hsulab.test`,
      displayName: `OAuth ${name}`,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    },
  });
  users.push(user.id);
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      factor,
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  if (passkey)
    await db.passkeyCredential.create({
      data: {
        userId: user.id,
        credentialId: `oauth-${name}-${suffix}-cred`,
        publicKey: Buffer.from("test-only"),
        counter: 0,
        transports: [],
        deviceType: "singleDevice",
        backedUp: false,
      },
    });
  return { user, token };
}

/** POST start, then follow the provider back to the callback, as a browser would. */
async function roundTrip(
  purpose: "login" | "link" | "reauth",
  cookies: Record<string, string>,
  options: {
    returnTo?: string;
    tamperState?: boolean;
    replay?: boolean;
    popup?: string;
    /** Runs between leaving for the provider and coming back (the callback re-checks). */
    beforeCallback?: () => Promise<unknown>;
  } = {},
) {
  const cookieHeader = (extra: Record<string, string> = {}) =>
    Object.entries({ ...cookies, ...extra })
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  const start = await app.request("/api/v1/auth/oauth/github/start", {
    method: "POST",
    headers: { origin, "content-type": "application/json", cookie: cookieHeader() },
    body: JSON.stringify({ purpose, returnTo: options.returnTo, popup: options.popup }),
  });
  if (start.status !== 200) return { start, callback: null };
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state")!;
  const stateCookie = /hsulab_oauth=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")![1]!;
  const popupCookie = /hsulab_oauth_popup=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")?.[1];
  const call = () =>
    app.request(`/api/v1/auth/oauth/github/callback?code=abc&state=${state}`, {
      headers: {
        cookie: cookieHeader({
          hsulab_oauth: options.tamperState ? "forged" : stateCookie,
          ...(popupCookie ? { hsulab_oauth_popup: popupCookie } : {}),
        }),
      },
    });
  await options.beforeCallback?.();
  const callback = await call();
  const replay = options.replay ? await call() : null;
  return { start, callback, replay };
}

const redirect = (response: Response | null | undefined) =>
  new URL(response!.headers.get("location")!);

try {
  const alice = await member("alice");
  const bob = await member("bob");

  // Unlinked GitHub accounts cannot sign in, and the continuation is kept for another try.
  nextProfile = { id: githubId, username: "alice-gh", twoFactor: false };
  const unlinked = await roundTrip(
    "login",
    {},
    { returnTo: "http://localhost:3002/interaction/x" },
  );
  assert.equal(redirect(unlinked.callback).searchParams.get("oauth_error"), "not_linked");
  assert.equal(
    redirect(unlinked.callback).searchParams.get("returnTo"),
    "http://localhost:3002/interaction/x",
  );

  // H1 (2026-12-09): a mailbox alone must not link its own 2FA'd GitHub account and so become a strong
  // session (administrator, high-risk actions). Linking is a factor change: an account that has a strong
  // factor links only from a session verified by one.
  const attackerId = `7${Date.now()}`;
  nextProfile = { id: attackerId, username: "attacker-gh", twoFactor: true };
  const victim = await member("victim", "EMAIL", true);
  const viaMailbox = await roundTrip("link", { [sessionCookie]: victim.token });
  assert.equal(viaMailbox.start.status, 403);
  assert.deepEqual(await viaMailbox.start.json(), { error: "strong_factor_required" });
  assert.equal(await db.externalIdentity.count({ where: { userId: victim.user.id } }), 0);
  // So the attacker's GitHub account never signs in as the victim.
  const attackerLogin = await roundTrip("login", {});
  assert.equal(redirect(attackerLogin.callback).searchParams.get("oauth_error"), "not_linked");
  // The callback checks the session that started it again: weaker by the time it returns, refused.
  const strongVictim = await member("victim-strong", "PASSKEY", true);
  const downgraded = await roundTrip(
    "link",
    { [sessionCookie]: strongVictim.token },
    {
      beforeCallback: () =>
        db.session.updateMany({
          where: { tokenHash: sessionDigest(strongVictim.token) },
          data: { factor: "EMAIL" },
        }),
    },
  );
  assert.equal(downgraded.start.status, 200);
  assert.equal(
    redirect(downgraded.callback).searchParams.get("oauth_error"),
    "strong_factor_required",
  );
  assert.equal(await db.externalIdentity.count({ where: { userId: strongVictim.user.id } }), 0);
  // First run (no strong factor yet) and a recovery sign-in may link.
  const firstRun = await member("first-run", "EMAIL", false);
  const firstLinked = await roundTrip("link", { [sessionCookie]: firstRun.token });
  assert.equal(redirect(firstLinked.callback).searchParams.get("linked"), "github");
  await db.externalIdentity.deleteMany({ where: { userId: firstRun.user.id } });
  const recovering = await member("recovering", "RECOVERY", true);
  const recoveryLinked = await roundTrip("link", { [sessionCookie]: recovering.token });
  assert.equal(redirect(recoveryLinked.callback).searchParams.get("linked"), "github");
  await db.externalIdentity.deleteMany({ where: { userId: recovering.user.id } });
  nextProfile = { id: githubId, username: "alice-gh", twoFactor: false };

  // Linking needs a signed-in, recent session.
  const anonymousLink = await roundTrip("link", {});
  assert.equal(anonymousLink.start.status, 401);

  const linked = await roundTrip("link", { [sessionCookie]: alice.token }, { replay: true });
  assert.equal(redirect(linked.callback).pathname, "/security");
  assert.equal(redirect(linked.callback).searchParams.get("linked"), "github");
  const identity = await db.externalIdentity.findFirst({ where: { userId: alice.user.id } });
  assert.equal(identity?.providerUserId, githubId);
  // A state is single use.
  assert.equal(redirect(linked.replay).searchParams.get("oauth_error"), "state");

  // Linking twice is refused before leaving for the provider.
  const again = await roundTrip("link", { [sessionCookie]: alice.token });
  assert.equal(again.start.status, 409);

  // Someone else cannot claim the same GitHub account.
  const taken = await roundTrip("link", { [sessionCookie]: bob.token });
  assert.equal(redirect(taken.callback).searchParams.get("oauth_error"), "identity_taken");

  // A callback without this browser's state cookie is rejected (login CSRF).
  const forged = await roundTrip("login", {}, { tamperState: true });
  assert.equal(redirect(forged.callback).searchParams.get("oauth_error"), "state");

  // The linked account signs in and returns to the waiting app.
  const login = await roundTrip("login", {}, { returnTo: "http://localhost:3002/interaction/y" });
  assert.equal(redirect(login.callback).pathname, "/");
  assert.equal(redirect(login.callback).searchParams.get("signed_in"), "github");
  assert.equal(
    redirect(login.callback).searchParams.get("returnTo"),
    "http://localhost:3002/interaction/y",
  );
  const newSession = new RegExp(`${sessionCookie}=([^;]+)`).exec(
    login.callback!.headers.get("set-cookie") ?? "",
  )?.[1];
  assert.ok(newSession);
  const me = await app.request("/api/v1/me", {
    headers: { cookie: `${sessionCookie}=${newSession}` },
  });
  assert.equal(((await me.json()) as { id: string }).id, alice.user.id);

  // A disabled account cannot sign in through its linked GitHub account.
  await db.user.update({ where: { id: alice.user.id }, data: { status: "DISABLED" } });
  const disabled = await roundTrip("login", {});
  assert.equal(redirect(disabled.callback).searchParams.get("oauth_error"), "not_linked");
  await db.user.update({ where: { id: alice.user.id }, data: { status: "ACTIVE" } });

  // Verifying again with the linked account (strong session step-up): only with two-factor on,
  // only for this account's own session, and back to the dashboard path it came from.
  await db.session.updateMany({ where: { userId: alice.user.id }, data: { factor: "EMAIL" } });
  const weakReauth = await roundTrip(
    "reauth",
    { [sessionCookie]: alice.token },
    { returnTo: "/admin/users" },
  );
  assert.equal(redirect(weakReauth.callback).pathname, "/admin/users");
  assert.equal(redirect(weakReauth.callback).searchParams.get("oauth_error"), "two_factor_off");
  const unchanged = await db.session.findUniqueOrThrow({
    where: { tokenHash: sessionDigest(alice.token) },
  });
  assert.equal(unchanged.factor, "EMAIL");
  nextProfile = { id: githubId, username: "alice-gh", twoFactor: true };
  const strongReauth = await roundTrip(
    "reauth",
    { [sessionCookie]: alice.token },
    { returnTo: "/admin/users" },
  );
  assert.equal(redirect(strongReauth.callback).pathname, "/admin/users");
  assert.equal(redirect(strongReauth.callback).searchParams.get("reauth"), "github");
  const renewed = await db.session.findUniqueOrThrow({
    where: { tokenHash: sessionDigest(alice.token) },
  });
  assert.equal(renewed.factor, "OAUTH_2FA");
  assert.ok(renewed.verifiedAt > unchanged.verifiedAt);
  // Someone else's GitHub account never verifies this session.
  const bobReauth = await roundTrip("reauth", { [sessionCookie]: bob.token });
  assert.equal(bobReauth.start.status, 409, "bob has no linked GitHub account");
  // An outside address is never a return path.
  const outside = await roundTrip(
    "reauth",
    { [sessionCookie]: alice.token },
    { returnTo: "//evil.example/x" },
  );
  assert.equal(redirect(outside.callback).host, new URL(origin).host);
  assert.equal(redirect(outside.callback).pathname, "/");
  nextProfile = { id: githubId, username: "alice-gh", twoFactor: false };

  // In a popup, the landing page names the opener's attempt; a normal round trip does not.
  const popupNonce = "p0pupN0nce-abcdefghijklmn";
  const popupLogin = await roundTrip("login", {}, { popup: popupNonce });
  assert.equal(redirect(popupLogin.callback).searchParams.get("popup"), popupNonce);
  assert.equal(redirect(popupLogin.callback).searchParams.get("signed_in"), "github");
  assert.equal(redirect(login.callback).searchParams.get("popup"), null);
  const popupForged = await roundTrip("login", {}, { popup: popupNonce, tamperState: true });
  assert.equal(redirect(popupForged.callback).searchParams.get("oauth_error"), "state");
  assert.equal(redirect(popupForged.callback).searchParams.get("popup"), popupNonce);
  const badNonce = await app.request("/api/v1/auth/oauth/github/start", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ purpose: "login", popup: "short" }),
  });
  assert.equal(badNonce.status, 400);

  // Unlinking removes it; the provider account can no longer sign in.
  const unlink = await app.request("/api/v1/me/identities/github/unlink", {
    method: "POST",
    headers: { origin, cookie: `${sessionCookie}=${alice.token}` },
  });
  assert.equal(unlink.status, 200);
  const afterUnlink = await roundTrip("login", {});
  assert.equal(redirect(afterUnlink.callback).searchParams.get("oauth_error"), "not_linked");

  console.log(
    "OAuth flow passed: linking, sign-in, popup, replay, forged state, taken, disabled, unlink",
  );
} finally {
  await db.oAuthState.deleteMany({ where: { createdAt: { gt: new Date(Date.now() - 600_000) } } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
}
