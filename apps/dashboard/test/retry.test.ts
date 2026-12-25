import { expect, test } from "bun:test";
import { retryWhile } from "../src/lib/retry";

const passing = new Error("passes by itself");
const isPassing = (failure: unknown) => failure === passing;

/** Fails `times` times, then answers. */
function flaky(times: number, failure = passing) {
  let calls = 0;
  const action = async () => {
    calls += 1;
    if (calls <= times) throw failure;
    return "done";
  };
  return { action, calls: () => calls };
}

test("a failure that passes by itself is tried again until it works", async () => {
  const { action, calls } = flaky(2);
  expect(await retryWhile(isPassing, action, { everyMs: 1, forMs: 1_000 })).toBe("done");
  expect(calls()).toBe(3);
});

test("it gives up after its time, with the last failure", async () => {
  const { action, calls } = flaky(Infinity);
  await expect(retryWhile(isPassing, action, { everyMs: 5, forMs: 20 })).rejects.toBe(passing);
  expect(calls()).toBeGreaterThan(1);
});

test("any other failure is thrown at once", async () => {
  const other = new Error("refused");
  const { action, calls } = flaky(1, other);
  await expect(retryWhile(isPassing, action, { everyMs: 1 })).rejects.toBe(other);
  expect(calls()).toBe(1);
});
