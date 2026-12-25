import { afterEach, expect, test } from "bun:test";
import {
  OnlySigningStopped,
  removalWords,
  removeSigningPasskey,
  requireVerified,
  signingAfterRemoval,
} from "../src/features/account/lib/revoke-passkey";
import type { Passkey } from "../src/api/contract";
import type { DeviceKey } from "../src/features/connect/api/types";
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

test("signing stops first only when another Passkey can confirm it; no answer from Connect blocks nothing", () => {
  const key = (credentialId: string, more: object = {}) =>
    ({ id: credentialId, kind: "PASSKEY", credentialId, revokedAt: null, ...more }) as DeviceKey;
  const passkey = { credentialId: "a", canSign: true } as Passkey;
  const after = (keys: DeviceKey[] | null, stopFailed = false) =>
    signingAfterRemoval(passkey, keys && { keys }, stopFailed);
  expect(after([key("a"), key("b")])).toBe("stops");
  expect(after([key("a"), key("b")], true)).toBe("stays");
  expect(after([key("a")])).toBe("stays");
  expect(after([key("a"), key("b", { revokedAt: "2026-12-25T00:00:00Z" })])).toBe("stays");
  expect(after([key("a"), key("pc", { kind: "CLI" })])).toBe("stays");
  expect(after([key("b")])).toBe("none");
  expect(after(null)).toBe("unknown");
  expect(signingAfterRemoval({ ...passkey, canSign: false }, null, false)).toBe("none");
});

test("a removal that leaves the Passkey signing says that machines stay connected, and what to do next", () => {
  expect(removalWords.stays.before).toContain("還能簽署");
  expect(removalWords.stays.after).toContain("仍會連線");
  expect(removalWords.stays.after).toContain("另一把 Passkey");
  expect(removalWords.unknown.before).toContain("回到這裡停止");
  expect(removalWords.stops.after).toBeUndefined();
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
