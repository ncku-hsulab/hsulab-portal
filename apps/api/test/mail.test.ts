import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { readConfig } from "../src/lib/config.ts";
import { createMailer } from "../src/lib/mail.ts";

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
  const messages: unknown[] = [];
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, `Bearer ${"a".repeat(64)}`);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    messages.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    response.writeHead(responseStatus, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ accepted, messageId: "test-id" }));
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
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
