import { afterEach, expect, test } from "bun:test";
import {
  OnlySigningStopped,
  removeSigningPasskey,
  requireVerified,
} from "../src/features/account/lib/revoke-passkey";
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
