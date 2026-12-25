import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  getPasskeys,
  revokePasskey,
  verifyEmailLogin,
  verifyMfa,
  verifyPasskeyLogin,
} from "../src/api/client";
import { isRecentLoginRequired } from "../src/features/account/reauth/reauth-context";
import { queryClient, SESSION_EXPIRED } from "../src/lib/query-client";

const originalFetch = globalThis.fetch;
const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
let ended = 0;
beforeEach(() => {
  ended = 0;
  const target = new EventTarget();
  target.addEventListener(SESSION_EXPIRED, () => ended++);
  Object.defineProperty(globalThis, "window", { value: target, configurable: true });
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  queryClient.clear();
  if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
  else Reflect.deleteProperty(globalThis, "window");
});
const respond = (status: number, body: unknown) => {
  globalThis.fetch = async () => Response.json(body, { status });
};

test("a direct action that finds the session ended clears private data and signs out", async () => {
  queryClient.setQueryData(["account", "passkeys"], [{ id: "cached" }]);
  respond(401, { error: "unauthorized" });
  await expect(revokePasskey("key-1")).rejects.toMatchObject({ status: 401 });
  expect(ended).toBe(1);
  expect(queryClient.getQueryData(["account", "passkeys"])).toBeUndefined();
});

test("sign-in form failures stay on the form", async () => {
  for (const [error, run] of [
    ["invalid_code", () => verifyEmailLogin("someone", "12345678")],
    ["mfa_expired", () => verifyMfa({ code: "123456" })],
    ["invalid_credential", () => verifyPasskeyLogin("challenge", {} as PublicKeyCredentialJSON)],
  ] as const) {
    respond(401, { error });
    await expect(run()).rejects.toMatchObject({ status: 401, code: error });
  }
  expect(ended).toBe(0);
});

test("needing a recent verification, a server error or no connection is not a sign-out", async () => {
  respond(403, { error: "recent_login_required" });
  const recent = await revokePasskey("key-1").catch((error: unknown) => error);
  expect(isRecentLoginRequired(recent)).toBe(true);
  expect((recent as Error).message).toBe("這項操作需要重新驗證。");
  respond(503, { error: "internal_error" });
  await expect(getPasskeys()).rejects.toMatchObject({ status: 503 });
  globalThis.fetch = async () => {
    throw new TypeError("offline");
  };
  await expect(getPasskeys()).rejects.toMatchObject({ status: 0 });
  expect(ended).toBe(0);
});

test("re-verification retries the action once, and never after a cancel or another failure", async () => {
  const { ApiError } = await import("../src/api/client");
  const { ReauthCancelled, withReauth } =
    await import("../src/features/account/reauth/reauth-context");
  const needsRecent = () => new ApiError(403, "需要重新驗證", "recent_login_required");
  let runs = 0;
  let asks = 0;
  const action = async () => {
    runs++;
    if (runs === 1) throw needsRecent();
    return "done";
  };
  expect(await withReauth(action, async () => (asks++, true))).toBe("done");
  expect([runs, asks]).toEqual([2, 1]);

  runs = 0;
  await expect(withReauth(action, async () => false)).rejects.toBeInstanceOf(ReauthCancelled);
  expect(runs).toBe(1);

  runs = 0;
  asks = 0;
  const forbidden = async () => {
    runs++;
    throw new ApiError(403, "沒有權限", "forbidden");
  };
  await expect(withReauth(forbidden, async () => (asks++, true))).rejects.toMatchObject({
    code: "forbidden",
  });
  expect([runs, asks]).toEqual([1, 0]);
});

test("an email sign-in on an account with a Passkey is asked for the stronger method", async () => {
  const { ApiError } = await import("../src/api/client");
  const { withReauth } = await import("../src/features/account/reauth/reauth-context");
  const refuse = (code: string) => new ApiError(403, "", code);
  // Adding a Passkey after signing in by email code: the server wants the existing Passkey first.
  let refusals = [refuse("strong_factor_required")];
  const asked: string[] = [];
  const ask = async (level: string) => (asked.push(level), true);
  const action = async () => {
    const next = refusals.shift();
    if (next) throw next;
    return "added";
  };
  expect(await withReauth(action, ask)).toBe("added");
  expect(asked).toEqual(["strong"]);

  // Verified by email when asked for a recent one, then asked for the strong one as well.
  refusals = [refuse("recent_login_required"), refuse("strong_factor_required")];
  asked.length = 0;
  expect(await withReauth(action, ask)).toBe("added");
  expect(asked).toEqual(["recent", "strong"]);

  // A recovery code is recent but too weak for most actions: the server repeats its first answer.
  refusals = [refuse("recent_login_required"), refuse("recent_login_required")];
  asked.length = 0;
  expect(await withReauth(action, ask)).toBe("added");
  expect(asked).toEqual(["recent", "strong"]);

  // Never asked twice for the same level.
  refusals = [refuse("strong_factor_required"), refuse("strong_factor_required")];
  asked.length = 0;
  await expect(withReauth(action, ask)).rejects.toMatchObject({ code: "strong_factor_required" });
  expect(asked).toEqual(["strong"]);
});
