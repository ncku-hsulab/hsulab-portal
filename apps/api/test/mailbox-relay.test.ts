import assert from "node:assert/strict";
import { unusedProtection } from "./fake-protection.ts";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { OpenAPIHono } from "@hono/zod-openapi";
import { exportJWK, generateKeyPair } from "jose";
import { verifyMailRequest } from "../../../packages/mail-auth.ts";
import { registerMailRoutes } from "../src/features/mailbox/routes.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";

test("mail relay preserves authenticated channel routing and removes decoded transport headers", async () => {
  const keys = await generateKeyPair("ES256", { extractable: true });
  const signing = JSON.stringify(await exportJWK(keys.privateKey));
  const verification = JSON.stringify(await exportJWK(keys.publicKey));
  const now = new Date();
  const user = {
    id: randomUUID(),
    username: "fixture-user",
    email: "fixture@example.invalid",
    displayName: "Fixture",
    status: "ACTIVE" as const,
    emailVerifiedAt: now,
    mfaRecoveryRequired: false,
    nasTier: null,
    nasAccessUpdatedAt: null,
    showRecentApps: true,
    deviceApprovalSignIn: true,
    itNotifications: false,
    workspaceTabs: [],
    consoleTabs: [],
    connectChainCreatedAt: null,
    kind: "PERSON" as const,
    createdAt: now,
    updatedAt: now,
  };
  const sessionId = randomUUID();
  const originalFetch = globalThis.fetch;
  const db = createDb("postgresql://localhost:5432/unused_mailbox_relay_test");
  try {
    for (const channel of ["production", "development"] as const) {
      const config = readConfig({
        DATABASE_URL: "postgresql://localhost:5432/unused_mailbox_relay_test",
        PUBLIC_ORIGIN: "http://localhost:5174",
        OTP_SECRET: "fixture-only-secret-32-characters",
        MAILBOX_WORKER_ORIGIN: "https://worker.example",
        MAILBOX_WORKER_CHANNEL: channel,
        MAILBOX_SIGNING_JWK: signing,
        MAILBOX_VERIFY_JWK: verification,
        MAILBOX_STORAGE_TOKEN: "a".repeat(64),
        S3_MAIL_BUCKET: "mail-local-relay-test",
      });
      const app = new OpenAPIHono();
      registerMailRoutes({
        app,
        db,
        config,
        origin: config.PUBLIC_ORIGIN,
        authenticateRequest: async () => ({
          user,
          roles: [],
          sessionId,
          method: "email",
          verifiedAt: now,
          recoveryRequired: false,
          automation: false,
          via: "cookie",
        }),
        clearSessionCookie() {},
        protection: unusedProtection,
        mailer: {
          async sendCode() {
            throw new Error("unused");
          },
          async sendNotice() {
            throw new Error("unused");
          },
        },
      });
      const id = randomUUID();
      for (const path of ["/mail/mailboxes", `/mail/messages/${id}/raw`]) {
        const binary = path.endsWith("/raw");
        const bytes = binary ? new Uint8Array([0, 1, 127, 255]) : new TextEncoder().encode("[]");
        globalThis.fetch = async (input, init) => {
          assert.equal(
            String(input),
            `${config.MAILBOX_WORKER_ORIGIN}${channel === "development" ? "/development" : ""}${path}`,
          );
          const actor = await verifyMailRequest(
            verification,
            new Headers(init?.headers).get("authorization")!.replace(/^Bearer /, ""),
            "GET",
            path,
            new Uint8Array(),
          );
          assert.deepEqual(actor, { id: user.id, sessionId });
          // fetch has already decoded bytes, but its response still carries upstream metadata.
          return new Response(bytes, {
            headers: {
              "Content-Type": binary ? "application/octet-stream" : "application/json",
              "Content-Encoding": "gzip",
              "Content-Length": "999",
              "Content-Disposition": 'attachment; filename="message.eml"',
              "Set-Cookie": "untrusted-cookie=value",
            },
          });
        };
        const response = await app.request(`/api/v1${path}`);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("content-encoding"), null);
        assert.equal(response.headers.get("content-length"), null);
        assert.equal(response.headers.get("set-cookie"), null);
        assert.equal(response.headers.get("cache-control"), "private, no-store");
        assert.equal(
          response.headers.get("content-disposition"),
          'attachment; filename="message.eml"',
        );
        assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
    await db.$disconnect();
  }
});
