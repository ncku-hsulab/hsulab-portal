import assert from "node:assert/strict";
import test from "node:test";
import { settleChange } from "../src/features/app-routes/config-changes.ts";
import { machineWait, serviceKey } from "../src/features/app-routes/machine-target.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { fakeConfigChanges } from "./fake-config-changes.ts";

const machineId = "00000000-0000-4000-8000-0000000000aa";
const member = "00000000-0000-4000-8000-0000000000bb";
const route = (patch: { machineClaimedBy?: string | null; machineService?: string } = {}) => ({
  machineId,
  machineService: patch.machineService ?? "jupyter",
  machineClaimedBy: patch.machineClaimedBy ?? null,
});
const confirmed = (publicServices: string[], owner: string | null = null) => ({
  allowed: new Set(publicServices.map((service) => serviceKey(machineId, service))),
  owners: new Map([[machineId, owner]]),
});

test("a machine route waits until the signed set allows its service, and again when it stops", () => {
  assert.equal(
    machineWait(route(), { allowed: new Set(), owners: new Map() }),
    "service_not_public",
  );
  assert.equal(machineWait(route(), confirmed(["ssh"])), "service_not_public");
  assert.equal(machineWait(route(), confirmed(["jupyter"])), null, "live");
  assert.equal(machineWait(route(), confirmed([])), "service_not_public", "back to waiting");
  assert.equal(
    machineWait({ machineId: null, machineService: null, machineClaimedBy: null }, confirmed([])),
    null,
    "an IP route never waits for a machine",
  );
});

test("a route attached before Portal knew the machine also waits for its member to be the owner", () => {
  const claimed = route({ machineClaimedBy: member });
  assert.equal(machineWait(claimed, confirmed(["jupyter"])), "machine_owner_required");
  assert.equal(
    machineWait(claimed, confirmed(["jupyter"], "someone-else")),
    "machine_owner_required",
  );
  assert.equal(machineWait(claimed, confirmed(["jupyter"], member)), null);
  assert.equal(machineWait(claimed, confirmed([], member)), "service_not_public");
});

/** Prisma enough for settleChange: a try-lock that is busy `busyPasses` times, then free. */
function compileDb(busyPasses: number) {
  const changes = fakeConfigChanges();
  const versions: { version: number; body: string }[] = [];
  let busy = busyPasses;
  let versionReads = 0;
  const tx = {
    gatewayConfigChange: changes,
    gatewayConfigVersion: {
      async findFirst() {
        versionReads++;
        return versions.at(-1) ?? null;
      },
    },
    async $queryRaw() {
      if (busy > 0) {
        busy -= 1;
        return [{ locked: false }];
      }
      return [{ locked: true }];
    },
  };
  const db = {
    ...tx,
    async $transaction(run: (client: typeof tx) => Promise<unknown>) {
      return run(tx);
    },
  } as unknown as Db;
  return { db, changes, versionReads: () => versionReads };
}

// Without a signing key nothing is signed: the compile stamps changes with "no version".
const unsigned = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/portal_unit",
  PUBLIC_ORIGIN: "http://127.0.0.1:5173",
  OTP_SECRET: "01234567890123456789012345678901",
});

test("a change waits for whoever holds the compile lock, then reads the version it got", async () => {
  const { db, changes } = compileDb(3);
  const change = Number((await changes.create()).id);
  const settled = await settleChange(db, unsigned, change, { waitMs: 1_000 });
  assert.deepEqual(settled, { configVersion: null, pending: false });
  assert.ok(changes.rows[0]!.compiledAt, "stamped by the pass that got the lock");
});

test("a change whose compile does not come in time answers pending", async () => {
  const { db, changes } = compileDb(1_000_000);
  const change = Number((await changes.create()).id);
  assert.deepEqual(await settleChange(db, unsigned, change, { waitMs: 30 }), {
    configVersion: null,
    pending: true,
  });
  assert.equal(changes.rows[0]!.compiledAt, null, "left for the sweep");
});

test("an already stamped request reads its receipt without compiling an empty batch", async () => {
  const { db, changes, versionReads } = compileDb(0);
  const { id } = await changes.create();
  await changes.updateMany({
    where: { id: { in: [id] } },
    data: { compiledAt: new Date(), version: 42 },
  });
  assert.deepEqual(await settleChange(db, unsigned, Number(id)), {
    configVersion: 42,
    pending: false,
  });
  assert.equal(versionReads(), 0);
});
