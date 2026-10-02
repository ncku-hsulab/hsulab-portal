import assert from "node:assert/strict";
import test from "node:test";
import worker from "./worker.ts";

test("authenticated mail is bounded, allowlisted and never reports failed sends as accepted", async () => {
  const sent = [];
  const env = {
    PORTAL_TOKEN: "a".repeat(64),
    WEBSITE_TOKEN: "b".repeat(64),
    ALLOWED_RECIPIENTS: ["yiyuhsu@gs.ncku.edu.tw", "nm6154041@gs.ncku.edu.tw"],
    EMAIL: {
      async send(message) {
        sent.push(message);
        return { messageId: "test-message" };
      },
    },
    SEND_LIMIT: {
      async limit() {
        return { success: true };
      },
    },
  };
  const payload = {
    to: env.ALLOWED_RECIPIENTS[0],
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
  assert.equal((await send({ ...payload, to: "outside@example.test" })).status, 403);
  assert.equal((await send({ ...payload, from: "spoof@example.test" })).status, 400);
  assert.equal(
    (await send({ ...payload, subject: "Header\r\nBcc: injected@example.test" })).status,
    400,
  );
  assert.equal((await send({ ...payload, text: "x".repeat(65_536) })).status, 413);
  assert.equal((await send({ ...payload, text: "x".repeat(8_001) })).status, 400);
  assert.equal(sent.length, 0);
  for (const token of [env.PORTAL_TOKEN, env.WEBSITE_TOKEN])
    assert.equal((await send(payload, token)).status, 202);
  assert.equal(sent[0].from, "noreply@hsulab.net");
  assert.equal(sent[0].html, "<p>您的驗證碼<br>&lt;script&gt;</p>");
  assert.equal(sent[0].text, payload.text);
  env.SEND_LIMIT.limit = async () => ({ success: false });
  const limited = await send();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal(sent.length, 2);
  env.SEND_LIMIT.limit = async () => ({ success: true });
  env.EMAIL.send = async () => {
    throw Object.assign(new Error("not verified"), { code: "E_RECIPIENT_NOT_ALLOWED" });
  };
  assert.equal((await send()).status, 422);
  env.EMAIL.send = async () => {
    throw new Error("provider unavailable");
  };
  assert.equal((await send()).status, 502);
  env.PORTAL_TOKEN = "";
  assert.equal((await send()).status, 503);
});
