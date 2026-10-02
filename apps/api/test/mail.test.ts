import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { readConfig } from "../src/lib/config.ts";
import { createMailer, createMailTransport, MailFailure } from "../src/lib/mail.ts";

test("Worker mail adapter authenticates, validates acceptance and fails without configuration", async () => {
  const base = {
    DATABASE_URL: "postgresql://localhost/test",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
  };
  assert.throws(() => readConfig({ ...base, MAIL_WORKER_TOKEN: "a".repeat(64) }));
  assert.throws(() =>
    readConfig({
      ...base,
      MAIL_WORKER_URL: "http://remote.test/send",
      MAIL_WORKER_TOKEN: "a".repeat(64),
    }),
  );
  await assert.rejects(
    createMailer(readConfig(base)).sendCode("user@example.test", "123456"),
    /not configured/,
  );
  let responseStatus = 202;
  let accepted = true;
  let messageId: unknown = "test-id";
  let rawBody: string | undefined;
  let retryAfter = "60";
  let dropReceipt = false;
  const messages: unknown[] = [];
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${"a".repeat(64)}`);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    messages.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (dropReceipt) {
      response.destroy();
      return;
    }
    response.writeHead(responseStatus, {
      "Content-Type": "application/json",
      "Retry-After": retryAfter,
    });
    response.end(rawBody ?? JSON.stringify({ accepted, messageId }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const config = readConfig({
      ...base,
      MAIL_WORKER_URL: `http://127.0.0.1:${address.port}/send`,
      MAIL_WORKER_TOKEN: "a".repeat(64),
    });
    assert.throws(() =>
      readConfig({
        ...base,
        MAIL_WORKER_URL: config.MAIL_WORKER_URL,
        MAIL_WORKER_TOKEN: config.MAIL_WORKER_TOKEN,
        SMTP_URL: "smtp://localhost:1025",
      }),
    );
    const mailer = createMailer(config);
    const send = createMailTransport(config);
    await mailer.sendCode("user@example.test", "123456");
    await mailer.sendNotice("user@example.test", "安全通知", "重設通知");
    assert.deepEqual(messages[1], {
      to: "user@example.test",
      subject: "安全通知",
      text: "重設通知",
    });
    responseStatus = 422;
    await assert.rejects(mailer.sendCode("user@example.test", "123456"), /422/);
    responseStatus = 202;
    accepted = false;
    await assert.rejects(
      mailer.sendNotice("user@example.test", "安全通知", "內容"),
      /did not accept/,
    );
    accepted = true;
    assert.deepEqual(await send("user@example.test", "Notice", "Text"), { messageId: "test-id" });
    const failure = (kind: MailFailure["kind"]) => (error: unknown) =>
      error instanceof MailFailure && error.kind === kind;
    for (messageId of [null, "", "x".repeat(513), "id\nInjected"])
      await assert.rejects(send("user@example.test", "Notice", "Text"), failure("unknown"));
    messageId = "test-id";
    for (rawBody of ["{bad JSON", "x".repeat(4097)])
      await assert.rejects(send("user@example.test", "Notice", "Text"), failure("unknown"));
    rawBody = undefined;
    for (responseStatus of [400, 401, 403, 404, 415, 422])
      await assert.rejects(send("user@example.test", "Notice", "Text"), failure("rejected"));
    for (responseStatus of [408, 500, 502, 503])
      await assert.rejects(send("user@example.test", "Notice", "Text"), failure("unknown"));
    responseStatus = 429;
    for (retryAfter of [
      "120",
      new Date(Date.now() + 120000).toUTCString(),
      "invalid",
      "172800",
      "999999999999999999999999999999999",
    ]) {
      const before = Date.now();
      await assert.rejects(send("user@example.test", "Notice", "Text"), (error: unknown) => {
        assert.ok(error instanceof MailFailure && error.kind === "limited" && error.retryAt);
        assert.ok(
          error.retryAt.getTime() >= before + 1000 && error.retryAt.getTime() <= 8640000000000000,
        );
        if (retryAfter === "120") assert.ok(error.retryAt.getTime() >= before + 120000);
        if (retryAfter === "172800") assert.ok(error.retryAt.getTime() >= before + 172800000);
        return true;
      });
    }
    dropReceipt = true;
    await assert.rejects(send("user@example.test", "Notice", "Text"), failure("unknown"));
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
