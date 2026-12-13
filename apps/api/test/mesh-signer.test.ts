import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { canonicalize } from "../../../packages/connect-jcs.ts";
import { meshEdgeIdentity, signMeshSigner } from "../src/features/connect-bridge/mesh-signer.ts";

test("Portal only attests the signer, never the private chain", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const userId = "0fdaa231-d2a3-49c4-81b3-c39ebe3c3c61";
  const keyId = "sha256:" + "3".repeat(64);
  const rootKeyId = "sha256:" + "4".repeat(64);
  const proof = signMeshSigner(
    { userId, rootKeyId, keyId, links: [{ payload: "private" }] },
    { kid: "stream", key: privateKey },
    Date.parse("2026-12-13T01:56:02.999Z"),
  );
  assert.equal(proof.kid, "stream");
  assert.equal(
    proof.body,
    canonicalize({
      type: "hsulab.mesh-signer/1",
      issuedAt: "2026-12-13T01:56:02Z",
      expiresAt: "2026-12-13T02:06:02Z",
      userId,
      keyId,
      rootKeyId,
    }),
  );
  assert.ok(
    verify(null, Buffer.from(proof.body), publicKey, Buffer.from(proof.signature, "base64url")),
  );
});

test("service identities are separate and use only configured canonical keys", () => {
  const gateway = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x!;
  const terminal = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x!;
  const config = { CONNECT_GATEWAY_PUBLIC_KEY: gateway, CONNECT_TERMINAL_PUBLIC_KEY: terminal };
  assert.deepEqual(meshEdgeIdentity(config, "gateway"), {
    type: "hsulab.mesh-edge/1",
    kind: "gateway",
    publicKey: gateway,
  });
  assert.equal(meshEdgeIdentity(config, "web-terminal")?.publicKey, terminal);
  assert.equal(meshEdgeIdentity({}, "gateway"), null);
  for (const key of [terminal, gateway + "=", Buffer.alloc(32).toString("base64url"), "invalid"]) {
    assert.equal(meshEdgeIdentity({ ...config, CONNECT_GATEWAY_PUBLIC_KEY: key }, "gateway"), null);
  }
});
