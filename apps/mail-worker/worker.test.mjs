import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.ts";

test("both authenticated applications can send to new email addresses through Resend", async (t) => {
  const sent = [];
  const idempotencyKeys = [];
  const replyToSend = t.mock.fn(() => Response.json({ id: "test-message" }));
  const env = {
    PORTAL_TOKEN: "a".repeat(64),
    WEBSITE_TOKEN: "b".repeat(64),
    RESEND_API_KEY: "re_fake_for_tests",
    SEND_LIMIT: {
      async limit() {
        return { success: true };
      },
    },
  };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(options.headers.get("Authorization"), `Bearer ${env.RESEND_API_KEY}`);
    assert.equal(options.redirect, "manual");
    sent.push(JSON.parse(options.body));
    idempotencyKeys.push(options.headers.get("Idempotency-Key"));
    return replyToSend();
  });
  const payload = {
    to: "new.member+activation@example.test",
    subject: "登入驗證碼",
    text: "您的驗證碼\n<script>",
  };
  const send = (body = payload, token = env.PORTAL_TOKEN) =>
    worker.fetch(
      new Request("https://mail.test/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }),
      env,
    );
  assert.equal((await send(payload, "c".repeat(64))).status, 401);
  for (const to of [
    "not-an-email",
    "Member <member@example.test>",
    "member@example.test,other@example.test",
    "member@example.test\r\nBcc: other@example.test",
    `${"x".repeat(254)}@example.test`,
    [payload.to],
  ]) {
    assert.equal((await send({ ...payload, to })).status, 400);
  }
  assert.equal((await send({ ...payload, from: "spoof@example.test" })).status, 400);
  assert.equal(
    (await send({ ...payload, subject: "Header\r\nBcc: injected@example.test" })).status,
    400,
  );
  assert.equal((await send({ ...payload, text: "x".repeat(65_536) })).status, 413);
  assert.equal((await send({ ...payload, text: "x".repeat(8_001) })).status, 400);
  assert.equal(sent.length, 0);
  for (const token of [env.PORTAL_TOKEN, env.WEBSITE_TOKEN]) {
    const accepted = await send(payload, token);
    assert.equal(accepted.status, 202);
    assert.deepEqual(await accepted.json(), { accepted: true, messageId: "test-message" });
  }
  assert.match(idempotencyKeys[0], /^portal\/[a-f0-9-]{36}$/);
  assert.match(idempotencyKeys[1], /^website\/[a-f0-9-]{36}$/);
  assert.equal(sent[0].from, "noreply@hsulab.net");
  assert.equal(sent[0].to, payload.to);
  assert.equal(sent[0].html, "<p>您的驗證碼<br>&lt;script&gt;</p>");
  assert.equal(sent[0].text, payload.text);
  env.SEND_LIMIT.limit = async () => ({ success: false });
  const limited = await send();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal(sent.length, 2);
  env.SEND_LIMIT.limit = async () => ({ success: true });
  replyToSend.mock.mockImplementation(() => Response.json({ statusCode: 422 }, { status: 422 }));
  assert.equal((await send()).status, 422);
  assert.equal(sent.length, 3);
  replyToSend.mock.mockImplementation(() =>
    Response.json({ statusCode: 429 }, { status: 429, headers: { "Retry-After": "120" } }),
  );
  const providerLimited = await send();
  assert.equal(providerLimited.status, 429);
  assert.equal(providerLimited.headers.get("Retry-After"), "120");
  assert.equal(sent.length, 4);
  replyToSend.mock.mockImplementation(
    () =>
      new Response(null, { status: 302, headers: { Location: "https://redirect.example.test" } }),
  );
  assert.equal((await send()).status, 502);
  assert.equal(sent.length, 5);
  replyToSend.mock.mockImplementation(() => Response.json({ statusCode: 503 }, { status: 503 }));
  assert.equal((await send()).status, 502);
  assert.equal(sent.length, 7);
  assert.equal(idempotencyKeys[5], idempotencyKeys[6]);
  assert.notEqual(idempotencyKeys[0], idempotencyKeys[5]);
  replyToSend.mock.mockImplementation(() => Response.json({}));
  assert.equal((await send()).status, 502);
  env.RESEND_API_KEY = "";
  assert.equal((await send()).status, 503);
  env.PORTAL_TOKEN = "";
  assert.equal((await send()).status, 503);
});
