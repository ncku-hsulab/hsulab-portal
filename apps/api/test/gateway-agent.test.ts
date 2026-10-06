import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { acceptConfig } from "../src/features/app-routes/gateway-agent.ts";
import { canonicalJson, signConfig } from "../src/features/app-routes/gateway-config.ts";

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const priv = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const pub = publicKey.export({ format: "der", type: "spki" }).toString("base64");

function signed(version: number, upstreamHost = "10.70.50.20", key = priv) {
  const body = canonicalJson({
    format: 1,
    version,
    issuedAt: "2026-10-06T00:00:00.000Z",
    suffix: "apps.hsulab.net",
    networks: ["10.70.0.0/16"],
    routes: [
      {
        id: "4f2c1f2e-8d7f-4b4b-9f1e-2a6b0f6f1a01",
        host: "notebook.apps.hsulab.net",
        enabled: true,
        upstream: { scheme: "http", host: upstreamHost, port: 8888, insecure: false },
        access: "SSO",
        sourceAllowlist: [],
      },
    ],
  });
  return { version, body, signature: signConfig(body, key) };
}

test("the agent applies only signed, valid, newer configurations", () => {
  assert.ok("config" in acceptConfig(signed(2), null, pub, undefined));
  assert.ok("config" in acceptConfig(signed(2), 2, pub, undefined), "same version is idempotent");
  assert.deepEqual(acceptConfig(signed(1), 2, pub, undefined), { refused: "older_version" });
  const otherKey = generateKeyPairSync("ed25519")
    .privateKey.export({ format: "der", type: "pkcs8" })
    .toString("base64");
  assert.deepEqual(acceptConfig(signed(3, "10.70.50.20", otherKey), 2, pub, undefined), {
    refused: "bad_signature",
  });
  const tampered = { ...signed(3), version: 4 };
  assert.deepEqual(acceptConfig(tampered, 2, pub, undefined), { refused: "version_mismatch" });
});

test("even a correctly signed configuration cannot target blocked addresses", () => {
  const decision = acceptConfig(signed(3, "10.70.50.1"), 2, pub, "10.70.50.1/32");
  assert.ok("refused" in decision && decision.refused.includes("blocked_target"));
  const outside = acceptConfig(signed(3, "192.168.1.5"), 2, pub, undefined);
  assert.ok("refused" in outside && outside.refused.includes("network_not_approved"));
});
