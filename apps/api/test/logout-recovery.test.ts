import assert from "node:assert/strict";
import test from "node:test";
import { logoutRecovery, returnAddress } from "../src/idp/logout-recovery.ts";

const registered = {
  uri: "https://hsulab.net/workspace/sign-in",
  state: "workspace-signed-out",
  registered: true,
};

test("a finished sign-in continues to the app's registered address with the same state", () => {
  assert.deepEqual(logoutRecovery({ signInActive: false, target: registered }), {
    kind: "continue",
    location: "https://hsulab.net/workspace/sign-in?state=workspace-signed-out",
  });
});

test("an address the client did not register is never followed", () => {
  const unregistered = { uri: "https://evil.example/", state: "x", registered: false };
  assert.deepEqual(logoutRecovery({ signInActive: false, target: unregistered }), {
    kind: "signed-out",
  });
});

test("without a named address a finished logout shows 已登出", () => {
  assert.deepEqual(logoutRecovery({ signInActive: false, target: undefined }), {
    kind: "signed-out",
  });
});

test("a still-active Portal sign-in is never reported as signed out or redirected as one", () => {
  assert.deepEqual(logoutRecovery({ signInActive: true, target: registered }), {
    kind: "not-finished",
  });
  assert.deepEqual(logoutRecovery({ signInActive: true, target: undefined }), {
    kind: "not-finished",
  });
});

test("the state is appended only when the request carried one", () => {
  assert.equal(
    returnAddress({ uri: "https://hsulab.net/", state: undefined, registered: true }),
    "https://hsulab.net/",
  );
  assert.equal(
    returnAddress({ uri: "https://hsulab.net/?a=1", state: "s p", registered: true }),
    "https://hsulab.net/?a=1&state=s+p",
  );
});
