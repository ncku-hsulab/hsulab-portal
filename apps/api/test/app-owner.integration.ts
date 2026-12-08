import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run against the dedicated local/CI test database, never the application database.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (
  databaseUrl.host !== "127.0.0.1:55432" ||
  !/^\/portal_[a-z0-9_]+_test$/.test(databaseUrl.pathname)
)
  throw new Error("Use a dedicated local container test database");
const db = createDb(databaseUrl.href);
const config = readConfig(process.env);
const api = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const prefix = `owner-${randomUUID().slice(0, 8)}`;
const appId = randomUUID();
const routeAppId = randomUUID();
const ssoAppId = randomUUID();
const routeId = randomUUID();
const people: string[] = [];
const roles: string[] = [];

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

async function person(name: string, roleKeys: string[]) {
  const token = sessionToken();
  const user = await db.user.create({
    data: {
      username: `${prefix}-${name}`,
      email: `${prefix}-${name}@lab.example`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
      sessions: {
        create: {
          tokenHash: sessionDigest(token),
          authMethod: "EMAIL",
          expiresAt: new Date(Date.now() + 600_000),
        },
      },
    },
  });
  people.push(user.id);
  return { id: user.id, cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` };
}

/**
 * Handing an app (and its route) to someone else, 2026-12-04: its owner may give it to another
 * active member, who is told; administrators may give it to anyone, any team role or the admin
 * role (the lab's). Nobody else may. An app always has an owner (2026-12-08).
 */
try {
  await role("member");
  await role("admin");
  await role("website:member");
  const owner = await person("owner", ["member"]);
  const next = await person("next", ["member"]);
  const outsider = await person("outsider", ["website:member"]);
  const admin = await person("admin", ["admin"]);

  const patch = (cookie: string, body: unknown) =>
    api.request(`/api/v1/admin/apps/${appId}`, {
      method: "PATCH",
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;
  const ownerOf = async () =>
    (await db.application.findUniqueOrThrow({ where: { id: appId } })).ownerId;

  await db.application.create({
    data: {
      id: appId,
      slug: `${prefix}-notes`,
      name: `${prefix}-notes`,
      category: "工具",
      type: "BOOKMARK",
      url: "https://notes.example.org/",
      enabled: true,
      ownerId: owner.id,
      roles: { create: { role: { connect: { key: "member" } } } },
      directoryRoles: { create: { role: { connect: { key: "member" } } } },
    },
  });

  const person_ = (id: string) => ({ personId: id });
  // Someone who does not manage the app cannot take it.
  assert.equal((await patch(next.cookie, { owner: person_(next.id) })).status, 404);
  // Nobody leaves it ownerless; the owner cannot give it to someone outside the lab's services.
  let response = await patch(owner.cookie, { owner: null });
  assert.equal(response.status, 400);
  assert.equal((await patch(admin.cookie, { owner: null })).status, 400);
  response = await patch(owner.cookie, { owner: person_(outsider.id) });
  assert.equal(response.status, 400);
  assert.equal(await error(response), "owner_not_member");
  response = await patch(owner.cookie, { owner: person_(randomUUID()) });
  assert.equal(await error(response), "unknown_owner");
  assert.equal(await ownerOf(), owner.id);

  // The owner can find who to hand it to: active people who can use lab services, by name.
  const candidates = async (cookie: string, query: string) =>
    api.request(`/api/v1/admin/apps/${appId}/owner-candidates?query=${encodeURIComponent(query)}`, {
      headers: { cookie, origin: config.PUBLIC_ORIGIN, "x-requested-with": "XMLHttpRequest" },
    });
  assert.equal((await candidates(next.cookie, prefix)).status, 404);
  const found = (await (await candidates(owner.cookie, prefix)).json()) as {
    people: { id: string; username: string }[];
    roles: { id: string }[];
  };
  const ids = found.people.map((person) => person.id);
  assert.ok(ids.includes(next.id) && ids.includes(admin.id) && ids.includes(owner.id));
  assert.ok(!ids.includes(outsider.id), "website-only accounts cannot own apps");

  // The owner hands it to another member, who is told.
  response = await patch(owner.cookie, { owner: person_(next.id) });
  assert.equal(response.status, 200);
  assert.equal(await ownerOf(), next.id);
  const notice = await db.notification.findFirst({
    where: { recipientId: next.id, topic: "membership.app_owner_transferred" },
  });
  assert.ok(notice, "the new owner is notified");
  // The former owner no longer manages it.
  assert.equal((await patch(owner.cookie, { owner: person_(owner.id) })).status, 404);

  // An administrator may give it to anyone, or to the lab (the admin role, named 管理員).
  assert.equal((await patch(admin.cookie, { owner: person_(outsider.id) })).status, 200);
  const adminRole = await db.role.findUniqueOrThrow({ where: { key: "admin" } });
  response = await patch(admin.cookie, { owner: { roleId: adminRole.id } });
  assert.equal(response.status, 200);
  const labView = (await response.json()) as {
    owner: { kind: string; name: string };
    mine: boolean;
  };
  assert.deepEqual(
    [labView.owner.kind, labView.owner.name, labView.mine],
    ["role", "管理員", true],
  );
  assert.equal(await ownerOf(), null);

  // ── Team roles (系統設定 › 角色) and a role as 負責人 ──
  const call = (cookie: string, path: string, method = "GET", body?: unknown) =>
    api.request(`/api/v1${path}`, {
      method,
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  // Only administrators manage roles; system roles stay fixed.
  assert.equal((await call(owner.cookie, "/admin/roles")).status, 403);
  const created = await call(admin.cookie, "/admin/roles", "POST", { name: `${prefix} 影像組` });
  assert.equal(created.status, 201);
  const team = (await created.json()) as { id: string; key: string; team: boolean };
  roles.push(team.id);
  assert.match(team.key, /^team:[0-9a-f]{8}$/);
  assert.equal(team.team, true);
  assert.equal(
    (await call(admin.cookie, "/admin/roles", "POST", { name: `${prefix} 影像組` })).status,
    409,
    "names are unique",
  );
  const member = await db.role.findUniqueOrThrow({ where: { key: "member" } });
  assert.equal((await call(admin.cookie, `/admin/roles/${member.id}/delete`, "POST")).status, 409);
  const other = (await (
    await call(admin.cookie, "/admin/roles", "POST", { name: `${prefix} 機器人組` })
  ).json()) as { id: string };
  roles.push(other.id);
  for (const who of [owner, next])
    assert.equal(
      (await call(admin.cookie, `/admin/roles/${team.id}/members`, "POST", { userId: who.id }))
        .status,
      200,
    );
  // Changing someone's system roles keeps their team roles.
  const nextRoles = async () =>
    (await db.userRole.findMany({ where: { userId: next.id }, include: { role: true } })).map(
      (row) => row.role.key,
    );
  const usersPatch = await api.request(`/api/v1/admin/users/${next.id}`, {
    method: "PATCH",
    headers: {
      cookie: admin.cookie,
      origin: config.PUBLIC_ORIGIN,
      "x-requested-with": "XMLHttpRequest",
      "content-type": "application/json",
    },
    body: JSON.stringify({ roles: ["member"], expectedRoles: ["member"] }),
  });
  assert.equal(usersPatch.status, 200, await usersPatch.clone().text());
  assert.deepEqual(((await usersPatch.json()) as { roles: string[] }).roles, ["member"]);
  assert.ok((await nextRoles()).includes(team.key), "the team role is kept");
  // The PATCH ended next's sessions: sign in again.
  const nextAgain = await person("next2", ["member"]);
  await call(admin.cookie, `/admin/roles/${team.id}/members`, "POST", { userId: nextAgain.id });

  // An administrator hands the app to the role: every holder is told and manages it.
  response = await patch(admin.cookie, { owner: { roleId: team.id } });
  assert.equal(response.status, 200);
  const view = (await response.json()) as { owner: unknown; section: string };
  assert.deepEqual(view.owner, {
    kind: "role",
    id: team.id,
    key: team.key,
    name: `${prefix} 影像組`,
  });
  assert.equal(view.section, "category", "a public category still comes first");
  const told = await db.notification.findMany({
    where: {
      topic: "membership.app_owner_transferred",
      recipientId: { in: [owner.id, nextAgain.id] },
    },
  });
  assert.ok(
    told.some((item) => item.recipientId === nextAgain.id),
    "holders are notified",
  );
  const app = await db.application.findUniqueOrThrow({ where: { id: appId } });
  assert.deepEqual([app.ownerId, app.ownerRoleId], [null, team.id]);
  // A holder manages it (and finds it in 我的應用); a non-holder gets 404.
  assert.equal((await patch(owner.cookie, { name: `${prefix}-notes-2` })).status, 200);
  const mine = (await (await call(owner.cookie, "/admin/apps?owner=me")).json()) as {
    id: string;
  }[];
  assert.ok(mine.some((item) => item.id === appId));
  assert.equal((await patch(outsider.cookie, { name: "x" })).status, 403);
  const stranger = await person("stranger", ["member"]);
  assert.equal((await patch(stranger.cookie, { name: "x" })).status, 404);
  // A holder may offer only the roles they hold, and hand it only to those.
  const offered = (await (await candidates(owner.cookie, "")).json()) as {
    roles: { id: string }[];
  };
  assert.deepEqual(
    offered.roles.map((item) => item.id),
    [team.id],
  );
  response = await patch(owner.cookie, { owner: { roleId: other.id } });
  assert.equal(await error(response), "role_not_held");
  // A system role other than the admin role is no owner; members cannot pick the admin role.
  response = await patch(admin.cookie, { owner: { roleId: member.id } });
  assert.equal(await error(response), "unknown_owner");
  response = await patch(owner.cookie, { owner: { roleId: adminRole.id } });
  assert.equal(await error(response), "role_not_held");
  // Administrators are offered the admin role first, by its readable name.
  const adminOffer = (await (await candidates(admin.cookie, "")).json()) as {
    roles: { id: string; name: string }[];
  };
  assert.deepEqual(adminOffer.roles[0], {
    ...adminOffer.roles[0],
    id: adminRole.id,
    name: "管理員",
  });
  assert.ok(adminOffer.roles.some((item) => item.id === team.id));
  // Leaving the role ends managing the app at once.
  assert.equal(
    (await call(admin.cookie, `/admin/roles/${team.id}/members/${owner.id}`, "DELETE")).status,
    200,
  );
  assert.equal((await patch(owner.cookie, { name: "x" })).status, 404);

  // Deleting the role shows what goes first, then never refuses; the app goes to the admin role.
  const impact = (await (await call(admin.cookie, `/admin/roles/${team.id}/deletion`)).json()) as {
    members: number;
    ownedApps: { id: string }[];
  };
  assert.equal(impact.members, 2);
  assert.deepEqual(
    impact.ownedApps.map((item) => item.id),
    [appId],
  );
  assert.equal((await call(admin.cookie, `/admin/roles/${team.id}/delete`, "POST")).status, 200);
  const after = await db.application.findUniqueOrThrow({ where: { id: appId } });
  assert.deepEqual([after.ownerId, after.ownerRoleId], [null, adminRole.id]);
  assert.ok(!(await nextRoles()).includes(team.key));
  // One owner at a time, enforced by the database too.
  await assert.rejects(
    db.application.update({
      where: { id: appId },
      data: { ownerId: admin.id, ownerRoleId: other.id },
    }),
  );
  // Never none: clearing both falls to the admin role, and so does deleting the owner.
  await db.application.update({ where: { id: appId }, data: { ownerId: null, ownerRoleId: null } });
  assert.equal(
    (await db.application.findUniqueOrThrow({ where: { id: appId } })).ownerRoleId,
    adminRole.id,
  );
  const leaving = await person("leaving", ["member"]);
  await db.application.update({
    where: { id: appId },
    data: { ownerId: leaving.id, ownerRoleId: null },
  });
  await db.user.delete({ where: { id: leaving.id } });
  const orphan = await db.application.findUniqueOrThrow({ where: { id: appId } });
  assert.deepEqual([orphan.ownerId, orphan.ownerRoleId], [null, adminRole.id]);

  // ── A route and its sign-in app are one entry with one owner ──
  const routeApp = await db.application.create({
    data: {
      id: routeAppId,
      slug: `${prefix}-route`,
      name: `${prefix} Proxmox`,
      category: "基礎建設",
      type: "FORWARD_AUTH",
      url: "https://pve.example.org/",
      ownerRole: { connect: { key: "admin" } },
    },
  });
  await db.application.create({
    data: {
      id: ssoAppId,
      slug: `${prefix}-sso`,
      name: `${prefix} Proxmox 登入`,
      category: "基礎建設",
      type: "OIDC",
      url: "https://pve.example.org/",
      oidcClientId: `${prefix}-sso-client`,
      ownerId: owner.id,
    },
  });
  await db.appRoute.create({
    data: {
      id: routeId,
      applicationId: routeApp.id,
      hostnameLabel: `${prefix}-pve`,
      upstreamScheme: "https",
      upstreamHost: "10.70.1.10",
      upstreamPort: 8006,
    },
  });
  const pair = async () =>
    (
      await db.application.findMany({
        where: { id: { in: [routeAppId, ssoAppId] } },
        select: { ownerId: true, ownerRoleId: true },
      })
    ).map((row) => [row.ownerId, row.ownerRoleId]);
  // Linking hands the sign-in app to the route's owner.
  assert.equal(
    (
      await call(admin.cookie, `/admin/app-routes/${routeId}/sso`, "POST", {
        applicationId: ssoAppId,
      })
    ).status,
    200,
  );
  assert.deepEqual(await pair(), [
    [null, adminRole.id],
    [null, adminRole.id],
  ]);
  // Its former owner no longer has it in 我的應用 (nor can manage it).
  const ownerMine = (await (await call(owner.cookie, "/admin/apps?owner=me")).json()) as {
    id: string;
  }[];
  assert.ok(!ownerMine.some((item) => item.id === ssoAppId));
  // Handing either half on hands both, with one notice about the route.
  const routePatch = (body: unknown, id: string) =>
    call(admin.cookie, `/admin/apps/${id}`, "PATCH", body);
  assert.equal((await routePatch({ owner: person_(owner.id) }, ssoAppId)).status, 200);
  assert.deepEqual(await pair(), [
    [owner.id, null],
    [owner.id, null],
  ]);
  const notices = await db.notification.findMany({
    where: {
      recipientId: owner.id,
      topic: "membership.app_owner_transferred",
      subjectId: { in: [routeAppId, ssoAppId] },
    },
  });
  assert.deepEqual(
    notices.map((item) => item.subjectId),
    [routeAppId],
    "one notice, about the route",
  );
  // 我的應用 lists the entry once: the route, not its sign-in app.
  const listed = (await (await call(owner.cookie, "/admin/apps?owner=me")).json()) as {
    id: string;
    mine: boolean;
  }[];
  assert.ok(listed.some((item) => item.id === routeAppId && item.mine));
  assert.ok(!listed.some((item) => item.id === ssoAppId));
  // Both halves stay manageable by the owner (the full list still has the sign-in app's record).
  const manageable = (await (await call(owner.cookie, "/admin/apps")).json()) as { id: string }[];
  assert.ok([routeAppId, ssoAppId].every((id) => manageable.some((item) => item.id === id)));
  assert.equal((await routePatch({ owner: { roleId: adminRole.id } }, routeAppId)).status, 200);
  assert.deepEqual(await pair(), [
    [null, adminRole.id],
    [null, adminRole.id],
  ]);
  console.log("app owner handoff (people and roles), team roles: ok");
} finally {
  await db.notification.deleteMany({ where: { recipientId: { in: people } } });
  await db.appRoute.deleteMany({ where: { id: routeId } });
  await db.application.deleteMany({ where: { id: { in: [appId, routeAppId, ssoAppId] } } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: people } } });
  await db.notification.deleteMany({ where: { recipientId: { in: people } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.role.deleteMany({ where: { id: { in: roles } } });
  await db.$disconnect();
}
