import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { updateUserSchema } from "../src/http/contracts.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { setAdminRosterState, type AdminRosterState } from "../src/lib/admin-roster.ts";
import { sessionCookieName } from "../src/lib/security.ts";
import { notificationFakes } from "./notification-fakes.ts";

/**
 * `rosterAdmins(actor)`: the genesis roster's administrators, given the signed-in actor (who must
 * be one of them to act as an administrator). Null: no roster; the `admin` role decides.
 */
function fixture(
  initialRoles = ["member", "website:admin"],
  rosterAdmins: (actor: string) => string[] | null = () => null,
) {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "x".repeat(32),
  });
  const actorId = randomUUID();
  const target = {
    id: randomUUID(),
    kind: "PERSON",
    username: "target",
    email: "target@example.test",
    displayName: "Target",
    status: "ACTIVE",
    emailVerifiedAt: new Date(),
    nasTier: null,
    roles: initialRoles.map((key) => ({ role: { key } })),
  };
  const effects: string[] = [];
  const roster = rosterAdmins(actorId);
  const rosterRow = roster && {
    version: 1,
    hash: "genesis",
    issuedAt: new Date("2026-12-09T10:00:00Z"),
    envelope: {
      payload: Buffer.from(
        JSON.stringify({
          type: "hsulab.admin-roster/1",
          version: 1,
          prevHash: "",
          admins: [...roster].sort().map((userId) => ({ userId, chainRootKeyId: "root" })),
          issuedAt: "2026-12-09T10:00:00Z",
        }),
      ).toString("base64url"),
      signatures: [],
    },
  };
  const models = {
    ...notificationFakes().models,
    // The roster is read inside the user write (lib/admin-roster.ts) and for the actor's rights.
    adminRosterVersion: { findFirst: async () => rosterRow ?? null },
    session: {
      async findUnique() {
        return {
          id: randomUUID(),
          authMethod: "EMAIL",
          verifiedAt: new Date(),
          recoveryOnly: false,
          revokedAt: null,
          expiresAt: new Date(Date.now() + 60000),
          user: {
            ...target,
            id: actorId,
            mfaRecoveryRequired: false,
            roles: [{ role: { key: "admin" } }],
          },
        };
      },
      async updateMany() {
        effects.push("revoke");
        return { count: 1 };
      },
    },
    user: {
      async findUnique() {
        return structuredClone(target);
      },
      async update({
        data,
      }: {
        data: { roles: { create: Array<{ role: { connect: { key: string } } }> } };
      }) {
        effects.push("update");
        target.roles = data.roles.create.map(({ role }) => ({ role: { key: role.connect.key } }));
        return structuredClone(target);
      },
    },
    auditEvent: {
      async create() {
        effects.push("audit");
      },
    },
  };
  const db = {
    ...models,
    async $transaction(
      callback: (tx: typeof models) => Promise<unknown>,
      options: { isolationLevel: string },
    ) {
      assert.equal(options.isolationLevel, "Serializable");
      return callback(models);
    },
  } as unknown as Db;
  const app = createApp({
    db,
    config,
    mailer: { async sendCode() {}, async sendNotice() {} },
    oauthProviders: new Map(),
  });
  // The in-process snapshot the session's roles read, from the same roster as the database.
  setAdminRosterState(
    roster
      ? {
          status: "verified",
          roster: {
            version: 1,
            hash: "genesis",
            issuedAt: new Date("2026-12-09T10:00:00Z"),
            admins: roster.map((userId) => ({ userId, chainRootKeyId: "root" })),
            userIds: new Set(roster),
            revokedSigners: [],
          },
        }
      : ({ status: "legacy" } satisfies AdminRosterState),
  );
  return {
    target,
    actorId,
    effects,
    request: (body: object) =>
      app.request(`/api/v1/admin/users/${target.id}`, {
        method: "PATCH",
        headers: {
          origin: config.PUBLIC_ORIGIN,
          "content-type": "application/json",
          cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=mock-session`,
        },
        body: JSON.stringify(body),
      }),
  };
}

test("role updates require unique expectedRoles; status-only and NAS payloads retain their shape", () => {
  assert.equal(updateUserSchema.safeParse({ roles: ["member"] }).success, false);
  assert.equal(
    updateUserSchema.safeParse({ roles: ["member"], expectedRoles: null }).success,
    false,
  );
  assert.equal(
    updateUserSchema.safeParse({ roles: ["member"], expectedRoles: ["member", "member"] }).success,
    false,
  );
  assert.equal(updateUserSchema.safeParse({ roles: ["member"], expectedRoles: [] }).success, true);
  assert.equal(updateUserSchema.safeParse({ status: "DISABLED" }).success, true);
  assert.equal(
    updateUserSchema.safeParse({ nasTier: null, expectedNasTier: "ADMIN" }).success,
    true,
  );
});

test("missing expectedRoles cannot bypass the real role update endpoint", async () => {
  const f = fixture();
  const response = await f.request({ roles: ["member"] });
  assert.equal(response.status, 400);
  assert.deepEqual(f.effects, []);
});

test("sorted exact comparison accepts reordered roles and revokes sessions only on success", async () => {
  const f = fixture();
  const response = await f.request({
    roles: ["member"],
    expectedRoles: ["website:admin", "member"],
  });
  assert.equal(response.status, 200);
  assert.deepEqual(f.target.roles, [{ role: { key: "member" } }]);
  assert.deepEqual(f.effects, ["update", "revoke", "audit"]);
});

test("stale roles cannot restore a revoked grant and conflict has no write/revocation/audit effects", async () => {
  const f = fixture();
  assert.equal(
    (await f.request({ roles: ["member"], expectedRoles: ["member", "website:admin"] })).status,
    200,
  );
  f.effects.length = 0;
  const response = await f.request({
    roles: ["member", "website:admin", "website:editor"],
    expectedRoles: ["member", "website:admin"],
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: "concurrent_change" });
  assert.deepEqual(f.target.roles, [{ role: { key: "member" } }]);
  assert.deepEqual(f.effects, []);
});

test("expectedRoles compares the whole current set, including unrecognized keys and empty legacy sets", async () => {
  const f = fixture(["member", "custom-role"]);
  assert.equal((await f.request({ roles: ["member"], expectedRoles: ["member"] })).status, 409);
  assert.equal(
    (await f.request({ roles: ["member"], expectedRoles: ["custom-role", "member"] })).status,
    200,
  );
  const empty = fixture([]);
  assert.equal((await empty.request({ roles: ["member"], expectedRoles: [] })).status, 200);
});

test("after the genesis, granting the admin role is refused; the roster is the only way in", async () => {
  const f = fixture(["member", "website:admin"], (actor) => [actor]);
  try {
    const response = await f.request({
      roles: ["member", "admin"],
      expectedRoles: ["member", "website:admin"],
    });
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "admin_roster_required" });
    assert.deepEqual(f.effects, []);
  } finally {
    setAdminRosterState({ status: "legacy" });
  }
});

test("after the genesis, changes that leave administrators alone still go through", async () => {
  const f = fixture(["member", "website:admin"], (actor) => [actor]);
  try {
    const response = await f.request({
      roles: ["member"],
      expectedRoles: ["member", "website:admin"],
    });
    assert.equal(response.status, 200);
    assert.deepEqual(f.effects, ["update", "revoke", "audit"]);
  } finally {
    setAdminRosterState({ status: "legacy" });
  }
});
