import { expect, test } from "bun:test";
import type { MachineDetail } from "../src/features/connect/api/types";
import type { SigningRequest } from "../src/features/connect/session/signer";
import { machineSummaries } from "../src/features/connect/machines/summaries";
import { waitForSignature } from "../src/features/connect/signing/wait-for-signature";

test("a service is not a public URL and a role is not one person", () => {
  const machine = {
    id: "demo",
    services: [
      { name: "private", publicRoute: false, routes: [] },
      { name: "web", publicRoute: true, routes: [{ routeId: "r", host: "web.test" }] },
    ],
    grants: [
      { grantee: { type: "user", id: "me" } },
      { grantee: { type: "user", id: "other" } },
      { grantee: { type: "user", id: "expired" }, expiresAt: "2000-01-01T00:00:00Z" },
      { grantee: { type: "role", id: "old" }, revokedAt: "2000-01-01T00:00:00Z" },
      { grantee: { type: "role", id: "lab" } },
      { grantee: { type: "role", id: "lab" } },
    ],
  } as MachineDetail;
  const result = machineSummaries(machine, "me");
  expect(result.services?.text).toBe("1 個網址");
  expect(result.access?.text).toBe("1 人 · 1 個角色");
});

test("cancelling a slow read discards even a signed reply and never overlaps reads", async () => {
  const read = Promise.withResolvers<SigningRequest>();
  const started = Promise.withResolvers<AbortSignal>();
  let calls = 0,
    settled = 0;
  const stop = waitForSignature(
    (signal) => {
      calls++;
      started.resolve(signal);
      return read.promise;
    },
    new Date(Date.now() + 60000).toISOString(),
    () => settled++,
    1,
  );
  const signal = await started.promise;
  await Bun.sleep(10);
  stop();
  read.resolve({ status: "SIGNED" } as SigningRequest);
  await Bun.sleep(5);
  expect(signal.aborted).toBe(true);
  expect(calls).toBe(1);
  expect(settled).toBe(0);
});

test("an expired request stops even without a network response", async () => {
  const result = Promise.withResolvers<SigningRequest | null>();
  waitForSignature(
    () => new Promise(() => {}),
    new Date(Date.now() + 20).toISOString(),
    result.resolve,
    1,
  );
  expect(await result.promise).toBeNull();
});
