import assert from "node:assert/strict";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import type Provider from "oidc-provider";
import type { Db } from "../src/lib/db.ts";
import type { Prisma } from "../src/generated/prisma/client.ts";
import { serveMemberDirectory } from "../src/idp/member-directory.ts";

// Run: mise exec -- node --test apps/api/test/member-directory.test.ts
// Typed boundary stubs only: no credentials, real provider storage, or database I/O.
// Auth review: pinned website client + roles scope + live verified admin/app checks.
// Website unlink can use its existing 60-second identity cache; these handler tests
// do not verify real OIDC issuance/revocation or website binding transactions.
const subject = "00000000-0000-4000-8000-000000000001";
type Token = Pick<
  InstanceType<Provider["AccessToken"]>,
  "isValid" | "clientId" | "accountId" | "scopes" | "grantId"
>;
type Account = Pick<
  Prisma.UserGetPayload<object>,
  "id" | "displayName" | "username" | "email" | "status" | "emailVerifiedAt"
>;

async function fixture(t: TestContext) {
  const state = {
    token: {
      isValid: true,
      clientId: "website",
      accountId: subject,
      scopes: new Set(["roles"]),
      grantId: "grant",
    } as Token | undefined,
    grantPresent: true,
    bindingPresent: true,
    session: {
      userId: subject,
      revokedAt: null as Date | null,
      expiresAt: new Date(Date.now() + 60000),
      user: { status: "ACTIVE" },
    },
    actor: {
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: [{ roleId: "admin-role", role: { key: "website:admin" } }],
    } as {
      status: string;
      emailVerifiedAt: Date | null;
      roles: { roleId: string; role: { key: string } }[];
    } | null,
    app: { enabled: true, type: "OIDC", roles: [{ roleId: "admin-role" }] },
    accounts: [] as Account[],
    queries: [] as Prisma.UserFindManyArgs[],
    tokens: [] as string[],
    grants: [] as string[],
    fail: false,
  };
  const provider = {
    AccessToken: {
      async find(value: string) {
        state.tokens.push(value);
        if (state.fail) throw new Error("storage unavailable");
        return state.token;
      },
    },
    Grant: {
      async find(id: string) {
        state.grants.push(id);
        return state.grantPresent ? { id } : undefined;
      },
    },
  };
  const bindings = {
    async find() {
      return state.bindingPresent ? { sessionId: "session" } : undefined;
    },
  };
  const db = {
    session: {
      async findUnique() {
        return state.session;
      },
    },
    user: {
      async findUnique(args: Prisma.UserFindUniqueArgs) {
        assert.equal(args.where.id, subject);
        return state.actor;
      },
      async findMany(args: Prisma.UserFindManyArgs) {
        state.queries.push(args);
        return state.accounts;
      },
    },
    application: {
      async findUnique(args: Prisma.ApplicationFindUniqueArgs) {
        assert.equal(args.where.oidcClientId, "website");
        return state.app;
      },
    },
  };
  // Production accepts full clients; the handler uses only these typed methods.
  const server = createServer((req, res) => {
    void serveMemberDirectory(
      req,
      res,
      provider as unknown as Provider,
      db as unknown as Db,
      "website",
      bindings,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  async function request(
    query = "query=member",
    authorization: string | null = "Bearer test-token",
    method = "GET",
  ) {
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/member-directory?${query}`, {
      method,
      headers: authorization === null ? {} : { authorization },
    });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const body: unknown = await response.json();
    return { status: response.status, body };
  }
  return { state, request };
}

test("directory denies guests, malformed bearer headers, and non-GET requests before lookup", async (t) => {
  const { state, request } = await fixture(t);
  for (const header of [null, "Basic credential", `Bearer ${"x".repeat(4096)}`])
    assert.equal((await request("query=member", header)).status, 401);
  assert.equal((await request("query=member", null, "POST")).status, 405);
  assert.deepEqual(state.tokens, []);
  assert.deepEqual(state.queries, []);
});

test("directory rejects missing/expired tokens, wrong client, missing account/scope, and revoked grants", async (t) => {
  const { state, request } = await fixture(t);
  const valid = state.token!;
  for (const token of [
    undefined,
    { ...valid, isValid: false },
    { ...valid, clientId: "other-app" },
    { ...valid, accountId: "" },
    { ...valid, scopes: new Set<string>() },
  ]) {
    state.token = token;
    assert.equal((await request()).status, 401);
  }
  state.token = valid;
  state.grantPresent = false;
  assert.equal((await request()).status, 401);
  assert.deepEqual(state.grants, ["grant"]);
  assert.deepEqual(state.queries, []);
});

test("directory denies missing, revoked, expired or mismatched central sessions", async (t) => {
  const { state, request } = await fixture(t);
  state.bindingPresent = false;
  assert.equal((await request()).status, 401);
  state.bindingPresent = true;
  const valid = state.session;
  for (const session of [
    { ...valid, revokedAt: new Date() },
    { ...valid, expiresAt: new Date(0) },
    { ...valid, userId: "other-user" },
    { ...valid, user: { status: "DISABLED" } },
  ]) {
    state.session = session;
    assert.equal((await request()).status, 401);
  }
  assert.deepEqual(state.queries, []);
});

test("directory rechecks explicit website admin, account verification, and app authorization", async (t) => {
  const { state, request } = await fixture(t);
  const valid = state.actor!;
  for (const actor of [
    null,
    { ...valid, roles: [{ roleId: "guest-role", role: { key: "guest" } }] },
    { ...valid, roles: [{ roleId: "member-role", role: { key: "member" } }] },
    { ...valid, roles: [{ roleId: "admin-role", role: { key: "admin" } }] },
    { ...valid, roles: [{ roleId: "admin-role", role: { key: "website:editor" } }] },
    { ...valid, status: "DISABLED" },
    { ...valid, status: "PENDING" },
    { ...valid, emailVerifiedAt: null },
  ]) {
    state.actor = actor;
    assert.equal((await request()).status, 403);
  }
  state.actor = valid;
  const app = state.app;
  for (const denied of [
    { ...app, enabled: false },
    { ...app, type: "BOOKMARK" },
    { ...app, roles: [] },
  ]) {
    state.app = denied;
    assert.equal((await request()).status, 403);
  }
  assert.deepEqual(state.queries, []);
});

test("directory bounds query length and requires exactly one valid search or subject", async (t) => {
  const { state, request } = await fixture(t);
  for (const query of [
    "",
    "query=a",
    "query=%20%20",
    `query=${"a".repeat(101)}`,
    "subject=bad",
    `query=member&subject=${subject}`,
  ]) {
    assert.equal((await request(query)).status, 400);
  }
  assert.deepEqual(state.queries, []);
  assert.equal((await request(`query=${"a".repeat(100)}`)).status, 200);
});

test("directory search is trimmed, capped at 20, exact on email, and restricted to active/pending", async (t) => {
  const { state, request } = await fixture(t);
  assert.equal((await request("query=%20Member%20")).status, 200);
  assert.deepEqual(state.queries, [
    {
      where: {
        status: { in: ["ACTIVE", "PENDING"] },
        OR: [
          { username: { contains: "Member", mode: "insensitive" } },
          { displayName: { contains: "Member", mode: "insensitive" } },
          { email: { equals: "Member", mode: "insensitive" } },
        ],
      },
      orderBy: { username: "asc" },
      take: 20,
      select: { id: true, displayName: true, username: true, email: true },
    },
  ]);
});

test("exact subject lookup remains status-filtered and returns only the directory contract", async (t) => {
  const { state, request } = await fixture(t);
  for (const status of ["ACTIVE", "PENDING"] as const) {
    state.accounts = [
      {
        id: subject,
        displayName: "Member",
        username: "member",
        email: "member@example.test",
        status,
        emailVerifiedAt: new Date(),
      },
    ];
    assert.deepEqual(await request(`subject=${subject}`), {
      status: 200,
      body: {
        items: [
          { subject, displayName: "Member", username: "member", email: "member@example.test" },
        ],
      },
    });
    assert.deepEqual(state.queries.at(-1)?.where, {
      status: { in: ["ACTIVE", "PENDING"] },
      id: subject,
    });
  }
  state.accounts = [];
  assert.deepEqual((await request(`subject=${subject}`)).body, { items: [] });
});

test("provider failure fails closed without leaking internal error details", async (t) => {
  const { state, request } = await fixture(t);
  state.fail = true;
  assert.deepEqual(await request(), { status: 503, body: { error: "unavailable" } });
  assert.deepEqual(state.queries, []);
});

test("PENDING lookup exposes only bounded labels and subject, never credentials, roles or sessions", async (t) => {
  const { state, request } = await fixture(t);
  // Email is an admin lookup label; immutable subject is the binding identity.
  // Extra synthetic properties ensure the response does not spread storage rows.
  const pending = {
    id: subject,
    displayName: "Pending",
    username: "pending",
    email: "unverified@example.test",
    status: "PENDING" as const,
    emailVerifiedAt: null,
    credentials: [{ secret: "test-only-secret" }],
    roles: [{ role: { key: "admin" } }],
    sessions: [{ tokenHash: "test-only-session-hash" }],
  };
  state.accounts = [pending];
  const result = await request(`subject=${subject}`);
  assert.deepEqual(result, {
    status: 200,
    body: {
      items: [
        {
          subject,
          displayName: "Pending",
          username: "pending",
          email: "unverified@example.test",
        },
      ],
    },
  });
  assert.deepEqual(state.queries.at(-1)?.select, {
    id: true,
    displayName: true,
    username: true,
    email: true,
  });
  assert.equal(state.queries.at(-1)?.take, 20);
  assert.deepEqual(state.queries.at(-1)?.where, {
    status: { in: ["ACTIVE", "PENDING"] },
    id: subject,
  });
});
