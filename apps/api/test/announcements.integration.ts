import assert from "node:assert/strict";
import { createApp } from "../src/app.ts";
import { catalog } from "../src/features/notifications/catalog.ts";
import type { ChannelAdapter, OutgoingMessage } from "../src/features/notifications/channels.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import { postLimits } from "../src/features/announcements/service.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Its own database on a local container (any port: another project's may hold its own port).
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.hostname !== "127.0.0.1")
  throw new Error("This integration check runs only against a local container");
databaseUrl.pathname = "/portal_announcements_test";
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("Announcements database must be empty");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const api = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const hour = 3_600_000;

async function person(name: string, roles: string[] = ["member"], verified = true) {
  for (const key of roles)
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: verified ? new Date() : null,
      // Joined a while ago, so earlier posts in this test count as unread.
      createdAt: new Date(Date.now() - 48 * hour),
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + hour),
    },
  });
  return { ...user, token };
}

const call = async (
  path: string,
  { token, method = "GET", body }: { token?: string; method?: string; body?: unknown } = {},
) => {
  const response = await api.request(`/api/v1${path}`, {
    method,
    headers: {
      origin: config.PUBLIC_ORIGIN,
      ...(token ? { cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: response.status,
    headers: response.headers,
    json: (await response.json()) as Record<string, any>,
  };
};

const post = (token: string, body: Record<string, unknown>) =>
  call("/announcements", {
    token,
    method: "POST",
    body: { title: "測試", body: "內容 [連結](https://example.test)", ...body },
  });

/** A channel that records what it was asked to send. */
function recorder() {
  const sent: { to: string; message: OutgoingMessage }[] = [];
  const adapter: ChannelAdapter = {
    respectsQuietHours: false,
    async send(recipient, message) {
      sent.push({ to: recipient.id, message });
      return { status: "sent" };
    },
  };
  return { adapter, sent };
}

try {
  const admin = await person("ann-admin", ["admin", "member"]);
  const alice = await person("ann-alice");
  const bob = await person("ann-bob");
  const carol = await person("ann-carol");
  const outsider = await person("ann-outsider", ["website:editor"]);
  const team = await db.role.create({ data: { key: "team:imaging", label: "影像組", team: true } });
  await db.userRole.create({ data: { userId: bob.id, roleId: team.id } });
  // Alice opts in to 公告 email; Bob turns 公告 push off.
  await db.notificationPreference.createMany({
    data: [
      { userId: alice.id, category: "announcements", channel: "EMAIL", enabled: true },
      { userId: bob.id, category: "announcements", channel: "PUSH", enabled: false },
    ],
  });

  // ── Who may post, and what only administrators may choose ──
  assert.equal(
    (await post(outsider.token, { audience: { all: true, roleIds: [], userIds: [] } })).status,
    403,
  );
  assert.equal(
    (
      await post(alice.token, {
        audience: { all: true, roleIds: [], userIds: [] },
        email: "FORCED",
      })
    ).json.error,
    "email_force_admin_only",
  );
  assert.equal(
    (await post(alice.token, { audience: { all: true, roleIds: [], userIds: [] }, pinned: true }))
      .json.error,
    "pin_admin_only",
  );
  // Only administrators address everyone (2026-12-09).
  const toAll = await post(alice.token, { audience: { all: true, roleIds: [], userIds: [] } });
  assert.equal(toAll.status, 403);
  assert.equal(toAll.json.error, "audience_all_admin_only");
  const aliceOptions = await call("/announcements/options", { token: alice.token });
  assert.equal(aliceOptions.json.poster.canTargetAll, false);
  assert.equal(aliceOptions.json.poster.dailyLimit, postLimits.member.day.limit);
  const adminOptions = await call("/announcements/options", { token: admin.token });
  assert.equal(adminOptions.json.poster.canTargetAll, true);
  assert.equal(adminOptions.json.poster.dailyLimit, postLimits.admin.day.limit);
  assert.equal(
    (await post(alice.token, { audience: { all: false, roleIds: [], userIds: [] } })).json.error,
    "audience_empty",
  );
  assert.equal(
    (
      await post(alice.token, {
        body: "[x](javascript:alert(1))",
        audience: { all: false, roleIds: [], userIds: [bob.id] },
      })
    ).json.error,
    "invalid_link",
  );
  assert.equal(
    (
      await post(alice.token, {
        audience: {
          all: false,
          roleIds: [],
          userIds: [admin.id, admin.id.replace(/.$/, (end) => (end === "0" ? "1" : "0"))],
        },
      })
    ).json.error,
    "unknown_person",
  );

  // ── Reach preview: who gets email when members ask for opt-in ──
  const reach = await call("/announcements/reach", {
    token: alice.token,
    method: "POST",
    body: { audience: { all: true, roleIds: [], userIds: [] } },
  });
  assert.equal(reach.status, 200);
  // Everyone but Alice herself: admin, bob, carol, outsider.
  assert.deepEqual(reach.json, { recipients: 4, emailOptIn: 0, emailVerified: 4, pushOff: 1 });

  // ── A member's post to a team role and one person: email only to who opted in ──
  const teamPost = await post(carol.token, {
    title: "影像組週會改時間",
    audience: { all: false, roleIds: [team.id], userIds: [alice.id] },
    email: "OPT_IN",
    push: true,
  });
  assert.equal(teamPost.status, 201);
  assert.equal(teamPost.json.recipients, 2);
  const teamId = teamPost.json.id as string;
  const teamNotes = await db.notification.findMany({
    where: { subjectId: teamId },
    include: { deliveries: true },
  });
  assert.deepEqual(teamNotes.map((row) => row.recipientId).sort(), [alice.id, bob.id].sort());
  const channelsOf = (id: string) =>
    teamNotes
      .find((row) => row.recipientId === id)!
      .deliveries.map((row) => row.channel)
      .sort();
  assert.deepEqual(channelsOf(alice.id), ["EMAIL", "PUSH"], "opted in to email; push by default");
  assert.deepEqual(channelsOf(bob.id), [], "no email switch, push turned off");

  // Visibility follows the audience: Bob (role), Alice (named), Carol (author), admins.
  for (const [who, sees] of [
    [alice, true],
    [bob, true],
    [carol, true],
    [admin, true],
    [outsider, false],
  ] as const) {
    const detail = await call(`/announcements/${teamId}`, { token: who.token });
    assert.equal(detail.status, sees ? 200 : 404, who.username);
    const list = await call("/announcements", { token: who.token });
    assert.equal(
      (list.json.items as { id: string }[]).some((item) => item.id === teamId),
      sees,
      who.username,
    );
  }

  // ── An administrator's 一定寄出 reaches every verified address ──
  const forced = await post(admin.token, {
    title: "NAS 維護",
    category: "MAINTENANCE",
    pinned: true,
    maintenance: {
      start: new Date(Date.now() + 24 * hour).toISOString(),
      end: new Date(Date.now() + 26 * hour).toISOString(),
    },
    audience: { all: true, roleIds: [], userIds: [] },
    email: "FORCED",
    push: false,
  });
  assert.equal(forced.status, 201);
  const forcedId = forced.json.id as string;
  const email = recorder();
  const push = recorder();
  await deliverNotifications(db, {
    channels: { EMAIL: email.adapter, PUSH: push.adapter },
    topics: catalog,
    origin: config.PUBLIC_ORIGIN,
  });
  const forcedMail = email.sent.filter((item) => item.message.path.endsWith(forcedId));
  assert.deepEqual(
    forcedMail.map((item) => item.to).sort(),
    [alice.id, bob.id, carol.id, outsider.id].sort(),
    "every recipient, whatever their switch",
  );
  assert.equal(forcedMail[0]!.message.required, "forced");
  assert.match(forcedMail[0]!.message.body, /維護時間/);
  assert.match(forcedMail[0]!.message.title, /^維護：NAS 維護$/);
  assert.equal(
    push.sent.filter((item) => item.message.path.endsWith(forcedId)).length,
    0,
    "push was not chosen",
  );
  const teamMail = email.sent.filter((item) => item.message.path.endsWith(teamId));
  assert.deepEqual(
    teamMail.map((item) => item.to),
    [alice.id],
  );
  assert.match(teamMail[0]!.message.body, /連結（https:\/\/example\.test）/);
  assert.equal(teamMail[0]!.message.required, false);

  // ── Pinned first, unread counts, mark read ──
  const bobList = await call("/announcements", { token: bob.token });
  assert.deepEqual(
    (bobList.json.items as { id: string }[]).map((item) => item.id),
    [forcedId, teamId],
  );
  assert.equal(bobList.json.unread, 2);
  assert.equal(
    (await call(`/announcements/${teamId}/read`, { token: bob.token, method: "POST" })).status,
    200,
  );
  assert.equal((await call("/announcements/unread-count", { token: bob.token })).json.unread, 1);
  const bobInbox = await db.notification.findFirst({
    where: { recipientId: bob.id, subjectId: teamId },
  });
  assert.ok(bobInbox?.readAt, "opening the announcement reads its inbox item");
  assert.equal(
    (await call(`/announcements/${teamId}/read`, { token: outsider.token, method: "POST" })).status,
    404,
  );
  assert.equal(
    (await call("/announcements/read-all", { token: bob.token, method: "POST" })).json.marked,
    1,
  );
  assert.equal((await call("/announcements/unread-count", { token: bob.token })).json.unread, 0);
  // The author's own posts never count as unread.
  assert.equal((await call("/announcements/unread-count", { token: admin.token })).json.unread, 1);

  // ── Editing: the author only; administrators delete but do not edit others' ──
  assert.equal(
    (
      await call(`/announcements/${teamId}`, {
        token: admin.token,
        method: "PATCH",
        body: { title: "x" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call(`/announcements/${teamId}`, {
        token: bob.token,
        method: "PATCH",
        body: { title: "x" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await call(`/announcements/${teamId}`, {
        token: outsider.token,
        method: "PATCH",
        body: { title: "x" },
      })
    ).status,
    404,
  );
  const edited = await call(`/announcements/${teamId}`, {
    token: carol.token,
    method: "PATCH",
    body: { title: "影像組週會改到週四", expiresAt: new Date(Date.now() + hour).toISOString() },
  });
  assert.equal(edited.status, 200);
  const detail = await call(`/announcements/${teamId}`, { token: carol.token });
  assert.equal(detail.json.title, "影像組週會改到週四");
  assert.ok(detail.json.editedAt);
  assert.deepEqual(detail.json.can, { edit: true, delete: true });
  assert.deepEqual(detail.json.audience.roles, [{ id: team.id, name: "影像組" }]);

  // Expired: gone from the list, still in 已過期 and by link.
  await db.announcement.update({
    where: { id: teamId },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.ok(
    !((await call("/announcements", { token: alice.token })).json.items as { id: string }[]).some(
      (item) => item.id === teamId,
    ),
  );
  assert.ok(
    (
      (await call("/announcements?status=expired", { token: alice.token })).json.items as {
        id: string;
      }[]
    ).some((item) => item.id === teamId),
  );
  assert.equal((await call(`/announcements/${teamId}`, { token: alice.token })).json.expired, true);

  // ── Deletion: never refused for the author or an admin; shows what goes with it ──
  assert.equal((await call(`/announcements/${teamId}/deletion`, { token: bob.token })).status, 403);
  const impact = await call(`/announcements/${teamId}/deletion`, { token: admin.token });
  assert.equal(impact.status, 200);
  assert.equal(impact.json.notifications, 2);
  assert.equal(
    (await call(`/announcements/${teamId}`, { token: bob.token, method: "DELETE" })).status,
    403,
  );
  assert.equal(
    (await call(`/announcements/${teamId}`, { token: admin.token, method: "DELETE" })).status,
    200,
  );
  assert.equal(await db.notification.count({ where: { subjectId: teamId } }), 0);
  assert.equal((await call(`/announcements/${teamId}`, { token: carol.token })).status, 404);

  // ── Audit ──
  const actions = await db.auditEvent.findMany({
    where: { targetType: "announcement" },
    orderBy: { createdAt: "asc" },
    select: { action: true, actorId: true },
  });
  assert.deepEqual(
    actions.map((row) => row.action),
    ["announcement.create", "announcement.create", "announcement.update", "announcement.delete"],
  );

  // ── Rate limits: a member 5 a day; deleting does not give posts back ──
  const postsBy = (id: string) =>
    db.auditEvent.count({ where: { actorId: id, action: "announcement.create" } });
  for (let index = await postsBy(carol.id); index < postLimits.member.day.limit; index++) {
    const made = await post(carol.token, {
      audience: { all: false, roleIds: [], userIds: [alice.id] },
    });
    assert.equal(made.status, 201, `post ${index + 1}`);
  }
  const daily = await post(carol.token, {
    audience: { all: false, roleIds: [], userIds: [alice.id] },
  });
  assert.equal(daily.status, 429);
  assert.equal(daily.json.scope, "day");
  assert.equal(daily.json.limit, postLimits.member.day.limit);
  const retryAfter = Number(daily.headers.get("retry-after"));
  assert.ok(Math.abs(Date.now() + retryAfter * 1000 - Date.parse(daily.json.retryAt)) < 5_000);
  assert.ok(Date.parse(daily.json.retryAt) > Date.now() + 20 * hour);
  // Racing requests never get past the limit together.
  const room = postLimits.member.day.limit - (await postsBy(alice.id));
  const racing = await Promise.all(
    Array.from({ length: room + 2 }, () =>
      post(alice.token, { audience: { all: false, roleIds: [], userIds: [bob.id] } }),
    ),
  );
  assert.equal(racing.filter((result) => result.status === 201).length, room);
  assert.equal(racing.filter((result) => result.status === 429).length, 2);

  // Members together post 60 a day; that never holds an administrator back.
  const adminPosts = await postsBy(admin.id);
  const memberPosts =
    (await db.auditEvent.count({
      where: { action: "announcement.create", createdAt: { gt: new Date(Date.now() - 24 * hour) } },
    })) - adminPosts;
  await db.auditEvent.createMany({
    data: Array.from({ length: Math.max(0, postLimits.member.site.limit - memberPosts) }, () => ({
      actorId: null,
      action: "announcement.create",
      outcome: "success",
      targetType: "announcement",
    })),
  });
  const site = await post(bob.token, {
    audience: { all: false, roleIds: [], userIds: [alice.id] },
  });
  assert.equal(site.status, 429);
  assert.equal(site.json.scope, "site");
  // An administrator: 10 an hour, counted apart from members.
  for (let index = adminPosts; index < postLimits.admin.hour.limit; index++) {
    const made = await post(admin.token, { audience: { all: true, roleIds: [], userIds: [] } });
    assert.equal(made.status, 201, `admin post ${index + 1}`);
  }
  const adminLimited = await post(admin.token, {
    audience: { all: true, roleIds: [], userIds: [] },
  });
  assert.equal(adminLimited.status, 429);
  assert.equal(adminLimited.json.scope, "hour");
  assert.equal(adminLimited.json.limit, postLimits.admin.hour.limit);

  // Unauthenticated: nothing.
  assert.equal((await call("/announcements")).status, 401);

  console.log("announcements integration: ok");
} finally {
  await db.$disconnect();
}
