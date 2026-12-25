import { afterEach, expect, test } from "bun:test";
import {
  OnlySigningStopped,
  removalProblem,
  removeOnceStopped,
  removeSigningPasskey,
  requireVerified,
} from "../src/features/account/lib/revoke-passkey";
import { ApiError } from "../src/api/client";
import { ReauthCancelled, reauthLevel } from "../src/features/account/reauth/reauth-context";

/** The steps, recorded in order; `fails` names the one that throws. */
function run(fails?: "sign" | "verify" | "stopSigning" | "remove") {
  const done: string[] = [];
  const failure = new ReauthCancelled();
  const step = (name: string) => async () => {
    done.push(name);
    if (name === fails) throw failure;
  };
  const result = removeSigningPasskey({
    sign: step("sign"),
    verify: step("verify"),
    stopSigning: step("stopSigning"),
    remove: step("remove"),
  }).catch((error: unknown) => error);
  return { done, result, failure };
}

test("a verification comes before signing stops, so cancelling it changes nothing", async () => {
  const cancelled = run("verify");
  expect(await cancelled.result).toBe(cancelled.failure);
  expect(cancelled.done).toEqual(["sign", "verify"]);
  const all = run();
  expect(await all.result).toBeUndefined();
  expect(all.done).toEqual(["sign", "verify", "stopSigning", "remove"]);
});

test("signing that stopped is told apart when the removal then fails", async () => {
  const half = run("remove");
  const failure = await half.result;
  expect(failure).toBeInstanceOf(OnlySigningStopped);
  expect((failure as Error).cause).toBe(half.failure);
  const refused = run("stopSigning");
  expect(await refused.result).toBe(refused.failure);
  expect(refused.done).not.toContain("remove");
});

const notStopped = new ApiError(409, "還在簽署", "signing_not_stopped");

test("the removal waits until Portal knows that signing stopped", async () => {
  let refusals = 2;
  const done: string[] = [];
  await removeSigningPasskey({
    sign: async () => undefined,
    verify: async () => undefined,
    stopSigning: async () => void done.push("stopSigning"),
    remove: async () => {
      done.push("remove");
      if (refusals-- > 0) throw notStopped;
    },
    wait: { everyMs: 1 },
  });
  expect(done).toEqual(["stopSigning", "remove", "remove", "remove"]);
  const other = new ApiError(403, "最後一種", "last_sign_in_method");
  let calls = 0;
  const refused = removeOnceStopped(async () => {
    calls += 1;
    throw other;
  });
  await expect(refused).rejects.toBe(other);
  expect(calls).toBe(1);
});

test("a Passkey that cannot be removed yet always names the next step", () => {
  expect(removalProblem(notStopped, "unknown")).toContain("先停止簽署");
  expect(removalProblem(notStopped, "stopped")).toContain("重設簽署");
  const other = new ApiError(403, "請先驗證信箱", "last_sign_in_method");
  expect(removalProblem(other, "stopped")).toBe("請先驗證信箱");
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("the verification asked for is the one the removal needs", async () => {
  const levelWith = async (recentUntil: string | null, strong: boolean) => {
    globalThis.fetch = (async () =>
      Response.json({
        recentUntil,
        strong,
        passkey: true,
        email: "lin@example.test",
        mfa: false,
        oauth: [],
      })) as unknown as typeof fetch;
    return requireVerified().then(() => null, reauthLevel);
  };
  const soon = new Date(Date.now() + 60_000).toISOString();
  expect(await levelWith(null, true)).toBe("recent");
  expect(await levelWith(soon, false)).toBe("strong");
  expect(await levelWith(soon, true)).toBeNull();
});
