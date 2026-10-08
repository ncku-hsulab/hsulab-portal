import assert from "node:assert/strict";
import { exportJWK, generateKeyPair } from "jose";
import { signMailRequest } from "../../packages/mail-auth.ts";
import worker from "./worker.ts";

const keys = await generateKeyPair("ES256", { extractable: true });
const developmentKeys = await generateKeyPair("ES256", { extractable: true });
const env = {
  STORAGE_ORIGIN: "https://storage.example",
  STORAGE_TOKEN: "synthetic-token",
  ASSERTION_PUBLIC_JWK: JSON.stringify(await exportJWK(keys.publicKey)),
  GMAIL_BACKUP_ADDRESS: "backup@example.org",
  READ_LIMIT: {
    async limit() {
      return { success: true };
    },
  },
};
const originalFetch = globalThis.fetch;
const originalError = console.error;
const errors = [];
let calls = 0;
let storageStatus = 200;
let storeFails = false;
let storeRedirects = false;
let selectedOrigin = env.STORAGE_ORIGIN;
let selectedToken = env.STORAGE_TOKEN;
try {
  console.error = (value) => errors.push(JSON.parse(value));
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.ok(String(url).startsWith(selectedOrigin + "/api/v1/internal/mail/"));
    assert.equal(options.headers.Authorization, "Bearer " + selectedToken);
    assert.equal(options.redirect, "manual");
    if (storeFails) throw new Error("Synthetic NAS outage");
    if (storeRedirects)
      return new Response(null, {
        status: 302,
        headers: { Location: "https://untrusted.example/mail" },
      });
    return Response.json({ ok: storageStatus === 200 }, { status: storageStatus });
  };
  assert.equal(
    (await worker.fetch(new Request("https://worker.example/mail/mailboxes"), env)).status,
    401,
  );
  assert.equal(calls, 0);
  const token = await signMailRequest(
    JSON.stringify(await exportJWK(keys.privateKey)),
    { id: crypto.randomUUID(), sessionId: crypto.randomUUID() },
    "GET",
    "/mail/mailboxes",
    new Uint8Array(),
  );
  const developmentEnv = {
    ...env,
    DEVELOPMENT_STORAGE_ORIGIN: "https://development-storage.example",
    DEVELOPMENT_STORAGE_TOKEN: "d".repeat(64),
    DEVELOPMENT_ASSERTION_PUBLIC_JWK: JSON.stringify(await exportJWK(developmentKeys.publicKey)),
  };
  const developmentToken = await signMailRequest(
    JSON.stringify(await exportJWK(developmentKeys.privateKey)),
    { id: crypto.randomUUID(), sessionId: crypto.randomUUID() },
    "GET",
    "/mail/mailboxes",
    new Uint8Array(),
  );
  const request = (channel, assertion) =>
    new Request(`https://worker.example${channel}/mail/mailboxes`, {
      headers: { Authorization: "Bearer " + assertion },
    });
  const beforeChannelChecks = calls;
  assert.equal((await worker.fetch(request("/development", token), developmentEnv)).status, 401);
  assert.equal((await worker.fetch(request("", developmentToken), developmentEnv)).status, 401);
  assert.equal((await worker.fetch(request("/development", developmentToken), env)).status, 503);
  for (const changes of [
    { DEVELOPMENT_STORAGE_TOKEN: env.STORAGE_TOKEN },
    { DEVELOPMENT_STORAGE_ORIGIN: env.STORAGE_ORIGIN },
    { DEVELOPMENT_STORAGE_ORIGIN: "http://127.0.0.1:3001" },
    { DEVELOPMENT_STORAGE_ORIGIN: "https://user:password@development-storage.example" },
    {
      DEVELOPMENT_ASSERTION_PUBLIC_JWK: JSON.stringify(
        JSON.parse(env.ASSERTION_PUBLIC_JWK),
        null,
        2,
      ),
    },
  ]) {
    assert.equal(
      (
        await worker.fetch(request("/development", developmentToken), {
          ...developmentEnv,
          ...changes,
        })
      ).status,
      503,
    );
  }
  assert.equal(
    calls,
    beforeChannelChecks,
    "Rejected channels must never reach either storage backend",
  );
  selectedOrigin = developmentEnv.DEVELOPMENT_STORAGE_ORIGIN;
  selectedToken = developmentEnv.DEVELOPMENT_STORAGE_TOKEN;
  assert.equal(
    (await worker.fetch(request("/development", developmentToken), developmentEnv)).status,
    200,
  );
  storeRedirects = true;
  const beforeDevelopmentRedirect = calls;
  assert.equal(
    (await worker.fetch(request("/development", developmentToken), developmentEnv)).status,
    503,
  );
  assert.equal(calls, beforeDevelopmentRedirect + 1);
  storeRedirects = false;
  selectedOrigin = env.STORAGE_ORIGIN;
  selectedToken = env.STORAGE_TOKEN;
  assert.equal(
    (
      await worker.fetch(
        new Request("https://worker.example/mail/mailboxes", {
          headers: { Authorization: "Bearer " + token },
        }),
        env,
      )
    ).status,
    200,
  );
  storeRedirects = true;
  const beforeRedirect = calls;
  assert.equal(
    (
      await worker.fetch(
        new Request("https://worker.example/mail/mailboxes", {
          headers: { Authorization: "Bearer " + token },
        }),
        env,
      )
    ).status,
    503,
  );
  assert.equal(calls, beforeRedirect + 1, "Storage redirects must not forward credentials.");
  storeRedirects = false;
  assert.equal(
    (
      await worker.fetch(
        new Request("https://worker.example/mail/messages", {
          headers: { Authorization: "Bearer " + token },
        }),
        env,
      )
    ).status,
    401,
  );
  let forwardFails = false;
  const message = () => ({
    from: "sender@example.org",
    to: "member@hsulab.net",
    rawSize: 10,
    raw: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("Synthetic"));
        controller.close();
      },
    }),
    async forward(address) {
      assert.equal(address, env.GMAIL_BACKUP_ADDRESS);
      if (forwardFails) throw new Error("Synthetic Gmail outage");
    },
  });
  await worker.email(message(), env);
  storageStatus = 400;
  await worker.email(message(), env);
  assert.equal(errors.at(-1).event, "mail.storage_failed");
  assert.equal(errors.at(-1).storageStatus, 400);
  assert.equal(errors.at(-1).gmailRetained, true);
  storageStatus = 200;
  storeFails = true;
  await worker.email(message(), env); // Gmail protects a failed NAS write.
  assert.equal(errors.at(-1).storageStatus, null);
  assert.equal(errors.at(-1).reason, "Error");
  assert.ok(!JSON.stringify(errors).includes(env.STORAGE_TOKEN));
  forwardFails = true;
  await assert.rejects(worker.email(message(), env), /mail_delivery_failed/);
  storeFails = false;
  await worker.email(message(), env); // A Gmail failure still tries NAS storage.
  console.log("Inbound Worker: signed proxy and independent Gmail/NAS failure handling passed.");
} finally {
  globalThis.fetch = originalFetch;
  console.error = originalError;
}
