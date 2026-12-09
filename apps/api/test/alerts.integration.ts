import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { createApp } from "../src/app.ts";
import { pruneHistory } from "../src/features/retention/retention.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Its own database: run with the committed migrations applied to portal_alerts_test.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_alerts_test";
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("Alerts database must be empty");
const token = "a".repeat(64);
const env = { ...process.env, DATABASE_URL: databaseUrl.href };
const config = readConfig({
  ...env,
  ALERTMANAGER_WEBHOOK_TOKEN: token,
  PROBE_SD_TOKEN: "p".repeat(64),
});
const mailer = { async sendCode() {}, async sendNotice() {} };
const api = createApp({ db, config, mailer });
const hour = 3_600_000;

async function person(
  name: string,
  roles: string[],
  status: "ACTIVE" | "DISABLED" = "ACTIVE",
  it = roles.includes("admin"),
) {
  for (const key of roles)
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@hsulab.test`,
      displayName: name,
      status,
      emailVerifiedAt: new Date(),
      itNotifications: it,
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const session = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(session),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + hour),
    },
  });
  return { ...user, session };
}

const post = (body: unknown, { bearer = token, app = api, raw = false } = {}) =>
  app.request("/api/v1/internal/alerts", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: raw ? (body as string) : JSON.stringify(body),
  });

const alert = (fingerprint: string, overrides: Record<string, unknown> = {}) => ({
  status: "firing",
  labels: {
    alertname: "HsuLabBackupStale",
    severity: "critical",
    namespace: "hsulab-production",
    cronjob: `job-${fingerprint}`,
  },
  annotations: {
    title: `每小時備份超過 2 小時沒有成功（${fingerprint}）`,
    description: "上次成功是 3 小時前。",
    hint: "查看最近的備份 Job 日誌。",
  },
  startsAt: "2026-12-02T01:00:00.000Z",
  endsAt: "0001-01-01T00:00:00Z",
  fingerprint,
  ...overrides,
});
const webhook = (alerts: unknown[], groupKey = '{}:{alertname="HsuLabBackupStale"}') => ({
  version: "4",
  groupKey,
  truncatedAlerts: 0,
  status: alerts.some((item) => (item as { status: string }).status === "firing")
    ? "firing"
    : "resolved",
  receiver: "portal",
  groupLabels: { alertname: "HsuLabBackupStale" },
  commonLabels: {},
  commonAnnotations: {},
  externalURL: "http://alertmanager:9093",
  alerts,
});

const alertRows = (recipientId: string) =>
  db.notification.findMany({
    where: { recipientId, topic: "alerts.system_alert" },
    orderBy: { createdAt: "asc" },
    include: { deliveries: true },
  });

try {
  const admin = await person("alerts-admin", ["admin", "member"]);
  const quiet = await person("alerts-admin-quiet", ["admin", "member"]);
  const member = await person("alerts-member", ["member"]);
  const disabled = await person("alerts-admin-off", ["admin"], "DISABLED");
  // An administrator without 「IT／基礎設施人員」: sees 需要處理, gets no alert notifications.
  const notIt = await person("alerts-admin-not-it", ["admin", "member"], "ACTIVE", false);
  const active = async () =>
    (
      (await (
        await api.request("/api/v1/admin/alerts/active", {
          headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${notIt.session}` },
        })
      ).json()) as { items: { id: string; severity: string; count: number }[] }
    ).items;
  // One administrator switched push off and email on for 系統告警.
  await db.notificationPreference.createMany({
    data: [
      { userId: quiet.id, category: "alerts", channel: "PUSH", enabled: false },
      { userId: quiet.id, category: "alerts", channel: "EMAIL", enabled: true },
    ],
  });

  // ── Authentication ──
  const unset = createApp({ db, config: readConfig(env), mailer });
  assert.equal((await post(webhook([alert("f1")]), { app: unset })).status, 404, "no token: 404");
  // Without any bearer, the same-origin guard refuses the write first.
  assert.equal((await post(webhook([alert("f1")]), { bearer: "" })).status, 403);
  assert.equal((await post(webhook([alert("f1")]), { bearer: "b".repeat(64) })).status, 401);
  assert.equal((await post(webhook([alert("f1")]), { bearer: token.slice(1) })).status, 401);
  const basic = await api.request("/api/v1/internal/alerts", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Basic ${token}` },
    body: JSON.stringify(webhook([alert("f1")])),
  });
  assert.equal(basic.status, 403, "not a bearer: refused by the same-origin guard");
  // The webhook secret opens nothing else: not the probe list, not a session.
  const probes = await api.request("/api/v1/internal/probe-targets", {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(probes.status, 401);
  const me = await api.request("/api/v1/me", { headers: { authorization: `Bearer ${token}` } });
  assert.equal(me.status, 401);
  assert.equal(await db.systemAlert.count(), 0, "nothing recorded without the secret");

  // ── Validation and size ──
  assert.equal((await post("{not json", { raw: true })).status, 400);
  assert.equal((await post({ ...webhook([alert("f1")]), version: "3" })).status, 400);
  assert.equal((await post(webhook([alert("zz")]))).status, 400, "fingerprint must be hex");
  const wrongType = await api.request("/api/v1/internal/alerts", {
    method: "POST",
    headers: { "content-type": "text/plain", authorization: `Bearer ${token}` },
    body: JSON.stringify(webhook([alert("f1")])),
  });
  assert.equal(wrongType.status, 400);
  const huge = webhook([alert("f1", { annotations: { title: "x", hint: "y".repeat(300_000) } })]);
  assert.equal((await post(huge)).status, 413);
  assert.equal(await db.systemAlert.count(), 0);

  // ── Firing: administrators only, default channels, once ──
  const first = await post(webhook([alert("f1")]));
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { received: 1, ignored: 0, notified: 2 });
  assert.equal((await alertRows(member.id)).length, 0, "members never receive 系統告警");
  assert.equal((await alertRows(disabled.id)).length, 0, "disabled administrators neither");
  assert.equal((await alertRows(notIt.id)).length, 0, "nor administrators with the IT switch off");
  const [fired] = await alertRows(admin.id);
  assert.ok(fired);
  assert.equal(fired.category, "alerts");
  assert.equal(fired.archivedAt, null, "inbox on by default");
  assert.deepEqual(
    fired.deliveries.map((row) => row.channel),
    ["PUSH"],
    "push on, email off by default",
  );
  const [quietFired] = await alertRows(quiet.id);
  assert.deepEqual(
    quietFired!.deliveries.map((row) => row.channel),
    ["EMAIL"],
    "each person's switches apply",
  );
  const inbox = (await (
    await api.request("/api/v1/notifications?category=alerts", {
      headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${admin.session}` },
    })
  ).json()) as { items: { title: string; body: string; url: string }[] };
  assert.equal(inbox.items[0]?.title, "每小時備份超過 2 小時沒有成功（f1）");
  assert.match(
    inbox.items[0]!.body,
    /^嚴重：上次成功是 3 小時前。\n建議：查看最近的備份 Job 日誌。/,
  );
  assert.equal(inbox.items[0]?.url, "/status");

  // Alertmanager repeats the group and retries: nobody hears it again.
  assert.deepEqual(await (await post(webhook([alert("f1")]))).json(), {
    received: 1,
    ignored: 0,
    notified: 0,
  });
  assert.equal((await alertRows(admin.id)).length, 1);

  // ── Grouping: new critical alerts in the group arrive as one notification; warnings never ──
  const grouped = await post(
    webhook([
      alert("f1"),
      alert("f2"),
      alert("f3", { labels: { alertname: "X", severity: "warning" } }),
    ]),
  );
  assert.equal(((await grouped.json()) as { notified: number }).notified, 2);
  const afterGroup = await alertRows(admin.id);
  assert.equal(afterGroup.length, 2, "f2 alone (f3 is a warning); f1 not repeated");
  assert.deepEqual((afterGroup[1]!.data as { count: number }).count, 1);
  assert.deepEqual((afterGroup[1]!.data as { fingerprints: string[] }).fingerprints, ["f2"]);
  const warningOnly = await post(
    webhook([alert("e1", { labels: { alertname: "DiskLow", severity: "warning" } })], "warn"),
  );
  assert.deepEqual(await warningOnly.json(), { received: 1, ignored: 0, notified: 0 });
  assert.equal(
    await db.notification.count({ where: { subjectId: { not: afterGroup[0]!.subjectId } } }),
    0,
  );
  const firingGroups = await active();
  assert.equal(firingGroups.length, 2, "需要處理 lists the critical group and the warning one");
  assert.deepEqual(
    firingGroups.map((group) => [group.severity, group.count]),
    [
      ["critical", 3],
      ["warning", 1],
    ],
  );

  // Severity none/info (e.g. Watchdog) is accepted and ignored.
  const watchdog = await post(
    webhook([alert("f9", { labels: { alertname: "Watchdog", severity: "none" } })], "watchdog"),
  );
  assert.deepEqual(await watchdog.json(), { received: 1, ignored: 1, notified: 0 });

  // ── Resolved: the firing notification turns into 已恢復 in place; nothing new is sent ──
  const resolve = webhook([
    alert("f1", { status: "resolved", endsAt: "2026-12-02T01:45:00.000Z" }),
  ]);
  const pushesBefore = await db.notificationDelivery.count();
  assert.equal(((await (await post(resolve)).json()) as { notified: number }).notified, 0);
  assert.equal(((await (await post(resolve)).json()) as { notified: number }).notified, 0);
  assert.equal((await alertRows(admin.id)).length, 2, "no second row");
  assert.equal(await db.notificationDelivery.count(), pushesBefore, "no push for a resolve");
  const recovered = (await alertRows(admin.id))[0]!;
  assert.equal((recovered.data as { status: string }).status, "resolved");
  assert.equal((recovered.data as { resolvedAt: string }).resolvedAt, "2026-12-02T01:45:00.000Z");
  assert.equal(
    ((await alertRows(admin.id))[1]!.data as { status: string }).status,
    "firing",
    "f2's notification is still firing",
  );
  const recoveredInbox = (await (
    await api.request("/api/v1/notifications?category=alerts", {
      headers: { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${admin.session}` },
    })
  ).json()) as { items: { id: string; title: string; body: string }[] };
  const shown = recoveredInbox.items.find((row) => row.id === recovered.id)!;
  assert.equal(shown.title, "已恢復：每小時備份超過 2 小時沒有成功（f1）");
  assert.match(shown.body, /已解除，持續約 45 分鐘/);
  assert.equal(recovered.id, afterGroup[0]!.id, "the same notification");

  // A late retry of the old firing does not undo the resolve.
  assert.equal(
    ((await (await post(webhook([alert("f1")]))).json()) as { notified: number }).notified,
    0,
  );
  // Firing again later (a newer start) is news again: a new notification.
  const again = await post(webhook([alert("f1", { startsAt: "2026-12-02T06:00:00.000Z" })]));
  assert.equal(((await again.json()) as { notified: number }).notified, 2);
  // A resolve never seen firing tells nobody.
  const unseen = await post(
    webhook([alert("f7", { status: "resolved", endsAt: "2026-12-02T02:00:00.000Z" })]),
  );
  assert.equal(((await unseen.json()) as { notified: number }).notified, 0);

  // Concurrent deliveries of the same new alert notify once.
  const racing = await Promise.all(
    Array.from({ length: 4 }, () => post(webhook([alert("f5"), alert("f6")]))),
  );
  const notified = await Promise.all(
    racing.map(async (response) => ((await response.json()) as { notified: number }).notified),
  );
  assert.equal(
    notified.reduce((sum, value) => sum + value, 0),
    2,
    "one notification per administrator",
  );

  // Retention drops resolved alerts after 30 days; firing ones stay known, so repeats stay quiet.
  await db.systemAlert.updateMany({ data: { updatedAt: new Date(Date.now() - 40 * 24 * hour) } });
  const counts = await pruneHistory(db);
  assert.ok((counts.systemAlerts ?? 0) >= 1);
  assert.equal(await db.systemAlert.count({ where: { status: "RESOLVED" } }), 0);
  assert.ok(await db.systemAlert.findUnique({ where: { fingerprint: "f1" } }), "firing kept");

  process.stdout.write(
    "Alert webhook auth, validation, dedupe, recipients and channel checks passed.\n",
  );
} finally {
  await db.notification.deleteMany();
  await db.notificationPreference.deleteMany();
  await db.systemAlert.deleteMany();
  await db.session.deleteMany();
  await db.user.deleteMany();
  await db.$disconnect();
}
