import assert from "node:assert/strict";
import { exportJWK, generateKeyPair } from "jose";
import { signMailRequest } from "../../packages/mail-auth.ts";
import worker from "./worker.ts";

const keys = await generateKeyPair("ES256", { extractable: true });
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
let calls = 0;
let storeFails = false;
let storeRedirects = false;
try {
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.ok(String(url).startsWith(env.STORAGE_ORIGIN + "/api/v1/internal/mail/"));
    assert.equal(options.headers.Authorization, "Bearer " + env.STORAGE_TOKEN);
    assert.equal(options.redirect, "manual");
    if (storeFails) throw new Error("Synthetic NAS outage");
    if (storeRedirects)
      return new Response(null, {
        status: 302,
        headers: { Location: "https://untrusted.example/mail" },
      });
    return Response.json({ ok: true });
  };
  assert.equal(
    (await worker.fetch(new Request("https://worker.example/mail/mailboxes"), env)).status,
    401,
  );
  assert.equal(calls, 0);
  const token = await signMailRequest(
    JSON.stringify(await exportJWK(keys.privateKey)),
    {
      id: crypto.randomUUID(),
      sessionId: crypto.randomUUID(),
    },
    "GET",
    "/mail/mailboxes",
    new Uint8Array(),
  );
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
  storeFails = true;
  await worker.email(message(), env); // Gmail protects a failed NAS write.
  forwardFails = true;
  await assert.rejects(worker.email(message(), env), /mail_delivery_failed/);
  storeFails = false;
  await worker.email(message(), env); // A Gmail failure still tries NAS storage.
  console.log("Inbound Worker: signed proxy and independent Gmail/NAS failure handling passed.");
} finally {
  globalThis.fetch = originalFetch;
}
