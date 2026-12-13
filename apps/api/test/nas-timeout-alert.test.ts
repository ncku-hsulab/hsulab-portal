import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { reconcileNasTimeout } from "../src/features/nas/timeout-alert.ts";
import { nasSyncError, renderStored } from "../src/features/notifications/catalog.ts";
import { notificationFakes } from "./notification-fakes.ts";

type Row = {
  id: string;
  topic: string;
  recipientId: string;
  subjectType: string;
  subjectId: string;
  createdAt: Date;
  data: unknown;
};

function fixture() {
  const f = notificationFakes();
  const rows: Row[] = [];
  const staff = [randomUUID(), randomUUID()];
  const accounts = Array.from({ length: 4 }, () => ({
    userId: randomUUID(),
    attempts: 3,
    nextAttemptAt: new Date(Date.now() + 900000),
    verifiedAt: new Date(0),
    errorCode: "nas_timeout",
  }));
  const tx = {
    ...f.models,
    $queryRaw: async () => [],
    notificationPreference: {
      findMany: async () => staff.map((userId) => ({ userId, channel: "PUSH", enabled: true })),
    },
    user: { findMany: async () => staff.map((id) => ({ id })) },
    nasAccount: { findMany: async () => accounts },
    auditEvent: {
      findMany: async ({ where }: { where: { actorId: { in: string[] } } }) =>
        accounts
          .filter((a) => where.actorId.in.includes(a.userId))
          .map((a) => ({ actorId: a.userId, detail: { errorCode: a.errorCode } })),
    },
    notification: {
      findMany: async () =>
        rows.filter((row) => (row.data as { status?: string }).status !== "resolved"),
      createManyAndReturn: async (
        input: Parameters<typeof f.models.notification.createManyAndReturn>[0],
      ) => {
        const created = await f.models.notification.createManyAndReturn(input);
        for (const row of created)
          rows.push({
            ...(input.data.find((d) => d.recipientId === row.recipientId)! as unknown as Row),
            id: row.id,
            createdAt: new Date(),
          });
        return created;
      },
      async update({ where, data }: { where: { id: string }; data: { data: unknown } }) {
        const row = rows.find((r) => r.id === where.id)!;
        row.data = data.data;
      },
    },
  };
  return {
    rows,
    staff,
    accounts,
    deliveries: f.deliveries,
    events: f.events,
    run: () => reconcileNasTimeout(tx as unknown as Parameters<typeof reconcileNasTimeout>[0]),
  };
}

const render = (row: Row) => renderStored(row, { actorName: null, timeZone: "Asia/Taipei" })!;

test("a shared DSM timeout fires once per IT recipient and recovers in place after the last account", async () => {
  const f = fixture();
  for (const a of f.accounts) a.attempts = 2;
  await f.run();
  assert.equal(f.rows.length, 0);
  for (const a of f.accounts) a.attempts = 3;
  await f.run();
  assert.equal(f.rows.length, 2);
  assert.equal(new Set(f.rows.map((r) => r.subjectId)).size, 1);
  assert.deepEqual(
    f.rows.map((r) => r.recipientId),
    f.staff,
  );
  const first = f.rows[0]!;
  assert.equal(render(first).title, "NAS 回應逾時");
  assert.match(render(first).body, /4 個帳號.*自動重試/);
  assert.doesNotMatch(render(first).body, /nas_timeout/);
  assert.equal(f.deliveries.length, 2);
  await f.run();
  assert.equal(f.events.length, 1);
  f.accounts[0]!.attempts = 0;
  await f.run();
  assert.match(render(first).body, /3 個帳號/);
  for (const a of f.accounts.slice(1, 3)) a.attempts = 0;
  f.accounts[3]!.errorCode = "nas_api_119";
  await f.run();
  assert.equal(render(first).title, "NAS 回應逾時");
  assert.match(render(first).body, /1 個帳號/);
  f.accounts[3]!.attempts = 0;
  await f.run();
  assert.equal(render(first).title, "NAS 回應已恢復");
  assert.match(render(first).body, /4 個帳號/);
  assert.deepEqual(render(first).override, { email: "off", push: "off" });
  assert.equal(f.rows.length, 2);
  assert.equal(f.deliveries.length, 2);
  assert.deepEqual(f.events.at(-1)?.userIds, f.staff);
  for (const a of f.accounts) a.attempts = 3;
  await f.run();
  assert.equal(f.rows.length, 4);
  assert.notEqual(first.subjectId, f.rows[2]!.subjectId);
  assert.equal(f.deliveries.length, 4);
  assert.equal(render(first).title, "NAS 回應已恢復");
  assert.match(render(f.rows[2]!).body, /3 個帳號/);
});

test("legacy timeouts need a later verification and unrelated errors stay account specific", async () => {
  const f = fixture();
  for (const a of f.accounts) a.attempts = 0;
  const a = f.accounts[0]!;
  const row = {
    id: randomUUID(),
    topic: nasSyncError.key,
    subjectType: "nas_account",
    subjectId: a.userId,
    createdAt: new Date(1000),
    recipientId: f.staff[0]!,
    data: { username: "test_account", errorCode: "nas_timeout" },
  };
  f.rows.push(row);
  await f.run();
  assert.equal(render(row).title, "NAS 回應逾時");
  a.verifiedAt = new Date(2000);
  await f.run();
  assert.equal(render(row).title, "NAS 回應已恢復");
  assert.equal(f.deliveries.length, 0);
  assert.match(
    render({ ...row, data: { username: "test_account", errorCode: "nas_api_119" } }).body,
    /test_account.*nas_api_119/,
  );
});
