import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { memberCanOpen } from "../src/features/app-directory/directory.ts";
import { previewAccess } from "../src/features/app-routes/access-preview.ts";
import {
  AccessIndex,
  admits,
  type AccessState,
  type SessionPrincipal,
} from "../src/features/app-routes/gateway-access.ts";
import type { GatewayRoute } from "../src/features/app-routes/gateway-config.ts";
import {
  accountActive,
  externalDecision,
  memberDecision,
  memberRule,
} from "../src/features/app-routes/member-access.ts";
import { accessContent } from "../src/features/gateway/access-state.ts";
import { admittedIn, externalCases, memberCases } from "./member-access-cases.ts";

/**
 * A path rule for this audience, or none (the route's own requirement, audience ANY). NONE comes
 * from two spellings of one prefix that fold together and must both hold.
 */
const rulesFor = (audience: string) => {
  const rule = (prefix: string, ruleAudience: string) => ({
    id: randomUUID(),
    prefix,
    methods: [],
    requirement: "SIGN_IN",
    audience: ruleAudience,
  });
  if (audience === "ANY") return [];
  if (audience === "NONE") return [rule("/X", "MEMBERS"), rule("/x", "EXTERNALS")];
  return [rule("/x", audience)];
};

const signInRoute = (members: boolean, externals: boolean) => ({
  mode: "SIGN_IN" as const,
  members,
  externals,
});

for (const item of memberCases) {
  const admitted = admittedIn(item.expected);
  const audience = item.audience ?? "ANY";

  test(`member rule: ${item.name}`, () => {
    const member = { active: accountActive(item.user), roles: item.user.roles };
    assert.equal(
      memberDecision(memberRule(item.route, item.appRoles), member, audience),
      item.expected,
    );
  });

  test(`agent, from the state the API builds: ${item.name}`, () => {
    const routeId = randomUUID();
    const userId = randomUUID();
    // The state's query keeps only active accounts (`accessContentIn`); the integration test
    // checks that filter against the database.
    const content = accessContent(
      1,
      {
        sessions: [],
        tokens: [],
        routes: [
          {
            id: routeId,
            memberRolesOnly: item.route.memberRolesOnly,
            application: { roles: item.appRoles.map((key) => ({ role: { key } })) },
          },
        ],
        users: accountActive(item.user)
          ? [
              {
                id: userId,
                kind: "PERSON",
                status: "ACTIVE",
                username: "case",
                email: "case@example.test",
                displayName: "Case",
                roles: item.user.roles.map((key) => ({ role: { key } })),
              },
            ]
          : [],
      },
      null,
    );
    const index = new AccessIndex({
      ...content,
      issuedAt: new Date().toISOString(),
    } as AccessState);
    const route = { id: routeId, access: signInRoute(item.route.membersEnabled, true) };
    assert.equal(index.admits(route, index.users.get(userId), audience), admitted);
  });

  if (audience === "ANY")
    test(`directory: ${item.name}`, () => {
      assert.equal(memberCanOpen({ ...item.route, roles: item.appRoles }, item.user), admitted);
    });

  test(`access preview: ${item.name}`, () => {
    const preview = previewAccess(
      {
        enabled: true,
        access: signInRoute(item.route.membersEnabled, true),
        rules: rulesFor(audience),
      } as never,
      item.route.memberRolesOnly ? item.appRoles : null,
      { kind: "member", active: accountActive(item.user), roles: item.user.roles },
      "/x",
      "GET",
    );
    assert.equal(preview.outcome, admitted ? "allowed" : "denied");
    assert.ok(preview.reasons.includes(item.expected), preview.reasons.join(", "));
  });
}

for (const item of externalCases) {
  const open = item.expected === "externals_open";

  test(`external rule: ${item.name}`, () => {
    assert.equal(externalDecision(item.externalsEnabled, item.audience), item.expected);
  });

  test(`agent, external person: ${item.name}`, () => {
    const routeId = randomUUID();
    const index = new AccessIndex({
      ...accessContent(1, { sessions: [], tokens: [], routes: [], users: [] }, null),
      issuedAt: new Date().toISOString(),
    } as AccessState);
    const route = { id: routeId, access: signInRoute(true, item.externalsEnabled) };
    const principal = {
      kind: "guest",
      guest: { route: routeId },
    } as unknown as SessionPrincipal;
    const need = { requirement: "SIGN_IN", audience: item.audience, ruleId: null } as const;
    assert.equal(admits(index, route as GatewayRoute, need, principal), open);
    // A grant for another app never counts here.
    const elsewhere = { kind: "guest", guest: { route: randomUUID() } } as never;
    assert.equal(admits(index, route as GatewayRoute, need, elsewhere), false);
  });

  test(`access preview, external person: ${item.name}`, () => {
    const preview = previewAccess(
      {
        enabled: true,
        access: signInRoute(true, item.externalsEnabled),
        rules: rulesFor(item.audience),
      } as never,
      null,
      { kind: "guest", admitted: true, reason: "guest_ok" },
      "/x",
      "GET",
    );
    assert.equal(preview.outcome, open ? "allowed" : "denied");
    assert.ok(preview.reasons.includes(open ? "guest_ok" : item.expected));
  });
}

test("the gateway enforces an explicit list even for matching roles", () => {
  const id = randomUUID(),
    allowed = randomUUID(),
    other = randomUUID();
  const route = { id, access: signInRoute(true, false) };
  const content = accessContent(
    1,
    {
      sessions: [],
      tokens: [],
      users: [],
      routes: [
        {
          id,
          memberRolesOnly: true,
          memberIds: [allowed],
          application: { roles: [{ role: { key: "admin" } }] },
        },
      ],
    },
    null,
  );
  const index = new AccessIndex({ ...content, issuedAt: new Date().toISOString() } as AccessState);
  const principal = (id: string) => ({
    id,
    roles: ["admin"],
    name: "Test",
    username: "test",
    email: "test@example.org",
  });
  assert.equal(index.admits(route, principal(allowed)), true);
  assert.equal(index.admits(route, principal(other)), false);
  assert.equal(index.admits(route, principal(allowed), "EXTERNALS"), false);
  assert.equal(
    memberDecision(
      { enabled: true, memberIds: [allowed], roles: null },
      { id: allowed, roles: [], active: false },
    ),
    "account_inactive",
  );
});
