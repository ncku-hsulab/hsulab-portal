import assert from "node:assert/strict";
import test from "node:test";
import {
  dropUnregisteredReturn,
  logoutRecovery,
  notFinishedMessage,
  returnAddress,
} from "../src/idp/logout-recovery.ts";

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

const allowed = (uri: string) => uri === "https://hsulab.net/workspace/sign-in";

test("an unregistered post-logout address is dropped and the other parameters are kept", () => {
  assert.equal(
    dropUnregisteredReturn(
      "client_id=a&post_logout_redirect_uri=https%3A%2F%2Fevil.example%2F&state=s",
      allowed,
    ),
    "client_id=a&state=s",
  );
});

test("a registered address and a request without one are left untouched", () => {
  assert.equal(
    dropUnregisteredReturn(
      "post_logout_redirect_uri=https%3A%2F%2Fhsulab.net%2Fworkspace%2Fsign-in",
      allowed,
    ),
    undefined,
  );
  assert.equal(dropUnregisteredReturn("client_id=a&state=s", allowed), undefined);
});

test("every copy of an unregistered address is dropped", () => {
  assert.equal(
    dropUnregisteredReturn(
      "post_logout_redirect_uri=https%3A%2F%2Fevil.example%2F&post_logout_redirect_uri=https%3A%2F%2Fhsulab.net%2Fworkspace%2Fsign-in",
      allowed,
    ),
    "",
  );
});

test("the active-sign-in message says the page expired only for a stale confirmation", () => {
  assert.match(notFinishedMessage("end_session_confirm"), /已過期/);
  assert.doesNotMatch(notFinishedMessage("end_session"), /過期/);
});
