import { isLocalTestHost } from "./support/local-db.ts";
import { freePort } from "./support/free-port.ts";
import assert from "node:assert/strict";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomInt,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { chainStartPayload, parseConnectKey } from "../src/features/connect-bridge/device-link.ts";
import { processBatch } from "../src/features/connect-bridge/notify.ts";
import { canonicalJson } from "../src/features/app-routes/gateway-config.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { createOidcProvider, createOidcServer } from "../src/idp/oidc.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// D6 empty chain (PROTOCOL §12.1a): `hsulab auth login` sends only its new key (`connect_key`);
// Portal builds link 1 when the person has a passkey and no known chain, the confirm page signs
// it, and the token response carries the signed link with `passkeyRoot`. Isolated database only.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = process.env.CLI_CONNECT_KEY_DB ?? "/portal_cli_connect_key_test";
// The production RP and origin, served locally: device links are offered only there.
const issuer = "https://portal.hsulab.net";
const rpID = "portal.hsulab.net";
const port = await freePort();
const transportOrigin = `http://127.0.0.1:${port}`;
const { privateKey: idTokenKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const config = readConfig({
  DATABASE_URL: databaseUrl.href,
  OTP_SECRET: randomBytes(32).toString("hex"),
  PUBLIC_ORIGIN: issuer,
  OIDC_ISSUER: issuer,
  OIDC_PORT: String(port),
  TRUST_PROXY: "true",
  TRUSTED_PROXY_IPS: "127.0.0.1",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({
    keys: [{ ...idTokenKey.export({ format: "jwk" }), kid: "cli-connect-key" }],
  }),
  OIDC_CLIENTS_JSON: "[]",
  CONNECT_SEALING_KEY: randomBytes(32).toString("base64"),
});
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("The connect_key database must be empty");
const server = createOidcServer(config, db, createOidcProvider(config, db));
await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));

const b64url = (bytes: Buffer) => bytes.toString("base64url");

/** A software authenticator: a P-256 key whose public half is stored as a COSE key. */
function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const cose = Buffer.concat([
    Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
    Buffer.from(jwk.x!, "base64url"),
    Buffer.from([0x22, 0x58, 0x20]),
    Buffer.from(jwk.y!, "base64url"),
  ]);
  return { id: b64url(Buffer.from(randomUUID())), cose, privateKey };
}
function assertion(key: { id: string; privateKey: KeyObject }, challenge: string) {
  const clientDataJSON = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge, origin: issuer, crossOrigin: false }),
  );
  const authenticatorData = Buffer.concat([
    createHash("sha256").update(rpID).digest(),
    Buffer.from([0x05]), // UP | UV
    Buffer.from([0, 0, 0, 1]),
  ]);
  const signature = sign(
    "sha256",
    Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]),
    key.privateKey,
  );
  return {
    id: key.id,
    rawId: key.id,
    type: "public-key",
    clientExtensionResults: {},
    response: {
      authenticatorData: b64url(authenticatorData),
      clientDataJSON: b64url(clientDataJSON),
      signature: b64url(signature),
    },
  };
}

const member = await db.role.create({ data: { key: "member", label: "member" } });
async function person(name: string, passkey: ReturnType<typeof authenticator> | null) {
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: [{ roleId: member.id }] },
    },
  });
  if (passkey)
    await db.passkeyCredential.create({
      data: {
        userId: user.id,
        credentialId: passkey.id,
        publicKey: passkey.cose,
        counter: 0,
        transports: ["internal"],
        deviceType: "multiDevice",
        backedUp: true,
      },
    });
  const token = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return { user, token, passkey };
}

/** The CLI's new key, as `hsulab auth login` sends it. */
function cliKey(label = "MacBook Air") {
  const publicKey = b64url(randomBytes(32));
  const noiseKey = b64url(randomBytes(32));
  return {
    param: b64url(Buffer.from(canonicalJson({ publicKey, noiseKey, label }))),
    publicKey,
    noiseKey,
    label,
  };
}

type DeviceLink = {
  payload: string;
  signature: { type: string; keyId: string; authenticatorData: string; clientDataJSON: string };
  passkeyRoot?: { credentialId: string; publicKey: string };
};

/**
 * The loopback browser flow for `who`, with `params` added to the authorization request.
 * `link` makes the page's passkey step: true signs the offered link, false only signs in.
 */
async function login(
  who: Awaited<ReturnType<typeof person>>,
  params: Record<string, string>,
  link: boolean,
): Promise<{ offered: boolean; html: string; body: Record<string, unknown> }> {
  const jar = new Map<string, string>([[sessionCookieName(issuer), who.token]]);
  const request = async (target: string, init: RequestInit = {}) => {
    const url = new URL(target);
    const headers = new Headers(init.headers);
    headers.set("x-forwarded-proto", "https");
    headers.set("x-forwarded-host", url.host);
    headers.set("Cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
    const response = await fetch(`${transportOrigin}${url.pathname}${url.search}`, {
      ...init,
      headers,
      redirect: "manual",
    });
    for (const entry of response.headers.getSetCookie()) {
      const pair = entry.split(";")[0] ?? "";
      const index = pair.indexOf("=");
      if (/Max-Age=0/i.test(entry)) jar.delete(pair.slice(0, index));
      else jar.set(pair.slice(0, index), pair.slice(index + 1));
    }
    return response;
  };
  const verifier = b64url(randomBytes(32));
  const redirect = `http://127.0.0.1:${randomInt(20_000, 60_000)}/callback`;
  const authorize = new URL(`${issuer}/auth`);
  for (const [name, value] of Object.entries({
    client_id: "hsulab-cli",
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid offline_access",
    state: randomBytes(8).toString("hex"),
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    device_name: "test",
    resource: `${issuer}/api`,
    ...params,
  }))
    authorize.searchParams.set(name, value);
  let current = authorize.href;
  let html = "";
  let offered = false;
  for (let step = 0; step < 10; step++) {
    let response = await request(current);
    if (response.status === 200 && new URL(current).pathname.startsWith("/interaction/")) {
      html = await response.text();
      offered = html.includes("data-link hidden>核准並開啟簽署");
      const options = /<script type="application\/json" id="link-options">(.*?)<\/script>/.exec(
        html,
      );
      const fields: Record<string, string> =
        link && offered && options
          ? {
              decision: "link",
              credential: JSON.stringify(
                assertion(
                  who.passkey!,
                  (JSON.parse(options[1]!) as { challenge: string }).challenge,
                ),
              ),
            }
          : { decision: "approve" };
      response = await request(current, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: issuer },
        body: new URLSearchParams(fields),
      });
      assert.ok([302, 303].includes(response.status), `decision posted (${response.status})`);
    }
    let next = new URL(response.headers.get("location") ?? "", current).href;
    if (response.status === 200 && new URL(current).pathname.startsWith("/auth/"))
      next = (
        (/data-continue href="([^"]+)"/.exec(await response.text()) ?? [])[1] ?? ""
      ).replaceAll("&amp;", "&");
    if (next.startsWith(redirect)) {
      const code = new URL(next).searchParams.get("code");
      assert.ok(code, next);
      const issued = await request(`${issuer}/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: "hsulab-cli",
          grant_type: "authorization_code",
          code,
          redirect_uri: redirect,
          code_verifier: verifier,
        }),
      });
      const body = (await issued.json()) as Record<string, unknown>;
      assert.equal(issued.status, 200, JSON.stringify(body));
      return { offered, html, body };
    }
    current = next;
  }
  throw new Error("no authorization code");
}

const notifyChain = async (
  recipient: string,
  events: { topic: "connect.chain_created" | "connect.chain_reset" }[],
) => {
  await db.connectBridgeRate.deleteMany({});
  const root = `sha256:${randomBytes(32).toString("hex")}`;
  const result = await processBatch(
    db,
    { config },
    events.map((event) => ({
      id: `${event.topic}:${randomUUID()}`,
      topic: event.topic,
      recipient,
      data:
        event.topic === "connect.chain_created"
          ? { chainRootKeyId: root, deviceLabel: "MacBook Air", method: "passkey" }
          : { chainRootKeyId: root, reason: "reset" },
    })),
  );
  assert.ok("accepted" in result);
  assert.equal(result.accepted.length, events.length, JSON.stringify(result));
};

try {
  // 1. A passkey and no chain: link 1 is offered, signed, and returned with passkeyRoot.
  const alice = await person("alice", authenticator());
  const key = cliKey();
  const first = await login(alice, { connect_key: key.param }, true);
  assert.ok(first.offered, "核准並開啟簽署 is offered");
  assert.ok(first.html.includes("第 2 個"), "link 1 (the passkey root is the first key)");
  const linked = first.body.hsulab_device_link as DeviceLink;
  assert.ok(linked, "the token response carries the signed link");
  const document = JSON.parse(Buffer.from(linked.payload, "base64url").toString()) as Record<
    string,
    unknown
  >;
  const keyId = `sha256:${createHash("sha256").update(Buffer.from(key.publicKey, "base64url")).digest("hex")}`;
  assert.equal(
    Buffer.from(linked.payload, "base64url").toString(),
    canonicalJson({
      type: "hsulab.device-link/1",
      userId: alice.user.id,
      chainSeq: 1,
      prevHash: "",
      newKey: { keyId, type: "ed25519", publicKey: key.publicKey, label: key.label },
      noiseKey: key.noiseKey,
      label: key.label,
    }),
    "Portal built exactly link 1 for this person and key",
  );
  assert.equal(document.userId, alice.user.id);
  const challenge = (
    JSON.parse(Buffer.from(linked.signature.clientDataJSON, "base64url").toString()) as {
      challenge: string;
    }
  ).challenge;
  assert.equal(
    challenge,
    createHash("sha256").update(Buffer.from(linked.payload, "base64url")).digest("base64url"),
  );
  assert.deepEqual(linked.passkeyRoot, {
    credentialId: alice.passkey!.id,
    publicKey: b64url(alice.passkey!.cose),
  });
  assert.equal(
    linked.signature.keyId,
    `sha256:${createHash("sha256").update(alice.passkey!.cose).digest("hex")}`,
  );

  // 只登入 on the same offer: a plain sign-in, nothing extra.
  const justSignIn = await login(alice, { connect_key: cliKey().param }, false);
  assert.ok(justSignIn.offered);
  assert.equal(justSignIn.body.hsulab_device_link, undefined);

  // 2. Once Connect reports the chain, no offer.
  await notifyChain(alice.user.id, [{ topic: "connect.chain_created" }]);
  const createdAt = (await db.user.findUniqueOrThrow({ where: { id: alice.user.id } }))
    .connectChainCreatedAt;
  assert.ok(createdAt);
  const known = await login(alice, { connect_key: cliKey().param }, true);
  assert.equal(known.offered, false);
  assert.ok(!known.html.includes("開啟簽署"), "nothing extra on the page");
  assert.equal(known.body.hsulab_device_link, undefined);
  // A CLI-built connect_link that is link 1 follows the same rule: no offer while a chain is known.
  const builtLink1 = chainStartPayload(alice.user.id, parseConnectKey(cliKey().param)!);
  const forked = await login(alice, { connect_link: builtLink1 }, true);
  assert.equal(forked.offered, false);
  assert.ok(forked.html.includes("你已經開啟簽署"), "the page says a chain exists");
  assert.equal(forked.body.hsulab_device_link, undefined);
  // A second creation keeps the earliest time.
  await notifyChain(alice.user.id, [{ topic: "connect.chain_created" }]);
  assert.deepEqual(
    (await db.user.findUniqueOrThrow({ where: { id: alice.user.id } })).connectChainCreatedAt,
    createdAt,
  );

  // A reset clears it (the offer is back); events apply in arrival order.
  await notifyChain(alice.user.id, [{ topic: "connect.chain_reset" }]);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: alice.user.id } })).connectChainCreatedAt,
    null,
  );
  assert.ok((await login(alice, { connect_key: cliKey().param }, false)).offered);
  await notifyChain(alice.user.id, [
    { topic: "connect.chain_reset" },
    { topic: "connect.chain_created" },
  ]);
  assert.ok(
    (await db.user.findUniqueOrThrow({ where: { id: alice.user.id } })).connectChainCreatedAt,
    "reset then created: a chain exists",
  );
  await notifyChain(alice.user.id, [
    { topic: "connect.chain_created" },
    { topic: "connect.chain_reset" },
  ]);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: alice.user.id } })).connectChainCreatedAt,
    null,
    "created then reset: no chain",
  );
  const resetNotice = await db.notification.findFirstOrThrow({
    where: { recipientId: alice.user.id, topic: "connect.chain_reset" },
    include: { deliveries: true },
  });
  assert.equal(resetNotice.url, "/security/passkeys");
  assert.deepEqual(
    resetNotice.deliveries.map((row) => row.channel).sort(),
    ["PUSH"],
    "email is opt-in",
  );

  // connect_link wins over connect_key: an invalid link only shows its note, no offer.
  const both = await login(
    alice,
    { connect_link: "bm90LWEtbGluaw", connect_key: cliKey().param },
    true,
  );
  assert.equal(both.offered, false);
  assert.ok(both.html.includes("簽署資料無效"));

  // An invalid connect_key is ignored: a plain sign-in.
  const invalid = await login(alice, { connect_key: "e30" }, true);
  assert.equal(invalid.offered, false);
  assert.ok(!invalid.html.includes("開啟簽署"));

  // 3. No passkey: no offer.
  const bob = await person("bob", null);
  const noPasskey = await login(bob, { connect_key: cliKey().param }, true);
  assert.equal(noPasskey.offered, false);
  assert.ok(!noPasskey.html.includes("開啟簽署"));
  assert.equal(noPasskey.body.hsulab_device_link, undefined);
  process.stdout.write(
    "D6 connect_key: link 1 offered only with a passkey and no known chain, passkeyRoot returned, chain flag follows created/reset in order.\n",
  );
} finally {
  server.close();
  await db.$disconnect();
}
