import assert from "node:assert/strict";
import test from "node:test";
import { passkeyAllowList } from "../src/features/auth/passkey.ts";

// Every Passkey of the account is listed, and each also offers another device (hybrid), so the
// browser shows its picker instead of going straight to this computer's own Passkey.
test("the allow list offers every Passkey and another device", () => {
  const list = passkeyAllowList([
    { credentialId: "a", transports: ["internal"] },
    { credentialId: "b", transports: ["hybrid", "internal"] },
    { credentialId: "c", transports: [] },
  ]);
  assert.deepEqual(list, [
    { id: "a", transports: ["internal", "hybrid"] },
    { id: "b", transports: ["hybrid", "internal"] },
    { id: "c", transports: ["hybrid"] },
  ]);
});
