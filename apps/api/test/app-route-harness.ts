import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { OpenAPIHono } from "@hono/zod-openapi";
import { unusedProtection } from "./fake-protection.ts";
import { fakeConfigChanges } from "./fake-config-changes.ts";
import { registerAppRouteRoutes } from "../src/features/app-routes/routes.ts";
import type { RouteRecord } from "../src/features/app-routes/store.ts";
import type { HostLookup } from "../src/features/app-routes/custom-hosts.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

/** The app-route API over an in-memory store with one route (shared by the route tests). */
const keys = generateKeyPairSync("ed25519");
export const privateKey = keys.privateKey
  .export({ format: "der", type: "pkcs8" })
  .toString("base64");
export const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).toString("base64");
export const env = {
  DATABASE_URL: "postgresql://localhost:5432/unused_test",
  PUBLIC_ORIGIN: "http://localhost:5173",
  OTP_SECRET: "test-only".padEnd(32, "x"),
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  GATEWAY_CONFIG_SIGNING_KEY: privateKey,
  GATEWAY_AGENT_TOKEN: "test-only".padEnd(32, "x"),
};
export const input = {
  name: "Example",
  hostnameLabel: "example",
  upstream: { scheme: "http", host: "10.71.0.5", port: 80, insecure: false },
  enabled: true,
  access: "PUBLIC",
  accessRoles: [],
  sourceAllowlist: [],
  listed: false,
  directoryRoles: [],
};
export const legacy = {
  format: 1,
  version: 1,
  issuedAt: "2026-11-09T00:00:00.000Z",
  suffix: "apps.hsulab.test",
  networks: ["10.71.0.0/16"],
  routes: [
    {
      id: randomUUID(),
      host: "example.apps.hsulab.test",
      enabled: true,
      upstream: input.upstream,
      access: "PUBLIC",
      sourceAllowlist: [],
      rules: [{ id: randomUUID(), prefix: "/api", methods: [], mode: "TOKEN" }],
    },
  ],
};
export const renderOptions = { authUrl: "http://127.0.0.1:8082", certResolver: "letsencrypt" };

/**
 * The app-route API over an in-memory store with one route: enough of Prisma for the change
 * service, the compiler (advisory lock, versions) and the overview.
 */
export function harness(
  extra: Record<string, string> = {},
  role: string | null = "admin",
  /** Public DNS for custom domains; by default every name has no record. */
  lookup: HostLookup = async () => ({ a: [], aaaa: [] }),
) {
  let actor = role;
  const config = readConfig({ ...env, ...extra });
  let record: RouteRecord | null = null;
  const versions: { version: number; body: string; signature: string; createdAt: Date }[] = [];
  const revisions: { routeId: string; revision: number; data: unknown; changed: string[] }[] = [];
  let inTransaction = false;
  let ownerId: string | null = null;
  const userId = randomUUID();
  /** Every Application slug the change service wrote, in order. */
  const applicationSlugs: string[] = [];
  /** The next write (application or route) throws this, once (a unique clash, say). */
  let fault: unknown = null;
  const failNextWrite = (error: unknown) => {
    fault = error;
  };
  const takeFault = () => {
    const error = fault;
    fault = null;
    if (error) throw error;
  };
  const latest = () => versions.at(-1) ?? null;
  const appRoute = {
    async findMany() {
      return record ? [record] : [];
    },
    async findUnique() {
      return record;
    },
    async findFirst({ where }: { where?: { customHost?: string; id?: { not?: string } } } = {}) {
      // Another route with this custom domain: only the one route can have it.
      if (where && "customHost" in where)
        return record && record.customHost === where.customHost && record.id !== where.id?.not
          ? record
          : null;
      return record;
    },
    async findUniqueOrThrow() {
      assert.ok(record);
      return record;
    },
    async create({ data }: { data: Record<string, unknown> }) {
      takeFault();
      record = {
        ...data,
        id: typeof data.id === "string" ? data.id : randomUUID(),
        revision: 1,
        updatedAt: new Date(),
        rules: [],
        application: {
          id: data.applicationId,
          name: input.name,
          ownerId,
          slug: String(data.slug ?? `route-${String(data.hostnameLabel)}`),
          oidcClientId: null,
          listed: false,
          category: "未分類",
          roles: [],
          directoryRoles: [],
        },
      } as unknown as RouteRecord;
      return record;
    },
    async update({ data }: { data: Record<string, unknown> }) {
      assert.ok(record);
      takeFault();
      const { rules: _rules, ...fields } = data;
      record = { ...record, ...fields } as RouteRecord;
    },
  };
  const tx = {
    appRoute,
    gatewayConfigChange: fakeConfigChanges(),
    async $queryRaw() {
      assert.equal(inTransaction, true, "locks are taken inside the transaction");
      // The one row a try-lock answers; the other locks ignore what they get back.
      return [{ locked: true }];
    },
    application: {
      async findMany() {
        return [];
      },
      async create({ data }: { data: { owner?: { connect: { id: string } }; slug?: string } }) {
        takeFault();
        // A person-owned app (a member's, or an administrator's MEMBER route); else the lab's.
        ownerId = data.owner?.connect.id ?? null;
        if (data.slug) applicationSlugs.push(data.slug);
        return { id: randomUUID() };
      },
      async findUnique({ where }: { where: { slug?: string } }) {
        // By slug: whether another app holds it (every slug the service wrote and kept).
        if (where.slug !== undefined)
          return applicationSlugs.includes(where.slug) ? { id: "held" } : null;
        // The owner of the route's app: the signed-in person (the harness has one person).
        return { ownerId, ownerRole: null, owner: { username: "admin" } };
      },
      async update({ data }: { data: { name?: string; slug?: string } }) {
        assert.ok(record);
        takeFault();
        if (data.name !== undefined) record.application.name = data.name;
        if (data.slug !== undefined) applicationSlugs.push(data.slug);
      },
    },
    appRouteRevision: {
      async create({ data }: { data: (typeof revisions)[number] }) {
        revisions.push(data);
      },
      async deleteMany() {
        return { count: 0 };
      },
      async findMany({ where }: { where: { revision: { gt: number } } }) {
        return revisions
          .filter((row) => row.revision > where.revision.gt)
          .map((row) => ({ ...row, actorId: null, createdAt: new Date() }))
          .reverse();
      },
      async findUnique({ where }: { where: { routeId_revision: { revision: number } } }) {
        return revisions.find((row) => row.revision === where.routeId_revision.revision) ?? null;
      },
    },
    nasAccount: {
      async count() {
        return 0;
      },
    },
    upstreamNetwork: {
      async findMany() {
        return [{ cidr: "10.71.0.0/16" }];
      },
    },
    role: {
      async count() {
        return 0;
      },
      async findMany() {
        return [];
      },
    },
    user: {
      // The one person the harness signs in as, with the roles the harness gives them.
      async findUnique({ where }: { where: { id: string } }) {
        if (where.id !== userId) return null;
        return {
          username: "admin",
          displayName: "Admin",
          status: "ACTIVE",
          roles: actor ? [{ role: { key: actor } }] : [],
        };
      },
    },
    gatewayAgentReport: {
      async findMany() {
        return [];
      },
    },
    gatewayAuthState: {
      async findUnique() {
        return { id: 1, generation: 7n };
      },
    },
    gatewayConfigVersion: {
      async findFirst() {
        return latest();
      },
      async findUnique({ where }: { where: { version: number } }) {
        return versions.find((row) => row.version === where.version) ?? null;
      },
      async create({ data }: { data: { version: number; body: string; signature: string } }) {
        assert.equal(inTransaction, true, "a version is signed inside the compile's transaction");
        versions.push({ ...data, createdAt: new Date() });
      },
    },
    auditEvent: {
      async create() {},
      async findMany() {
        return [];
      },
      async findFirst() {
        return null;
      },
    },
  };
  const db = {
    ...tx,
    async $transaction(run: (db: typeof tx) => Promise<unknown>) {
      inTransaction = true;
      try {
        return await run(tx);
      } finally {
        inTransaction = false;
      }
    },
  } as unknown as Db;
  const app = new OpenAPIHono();
  registerAppRouteRoutes(
    {
      app,
      db,
      config,
      origin: config.PUBLIC_ORIGIN,
      mailer: { async sendCode() {}, async sendNotice() {} },
      clearSessionCookie() {},
      protection: unusedProtection,
      authenticateRequest: async () =>
        actor === null
          ? null
          : {
              user: {
                id: userId,
                username: "admin",
                email: "admin@hsulab.test",
                displayName: "Admin",
                status: "ACTIVE",
                emailVerifiedAt: new Date(),
                mfaRecoveryRequired: false,
                createdAt: new Date(),
                updatedAt: new Date(),
                nasTier: null,
                nasAccessUpdatedAt: null,
                showRecentApps: true,
                deviceApprovalSignIn: true,
                workspaceTabs: [],
                consoleTabs: [],
                connectChainCreatedAt: null,
                kind: "PERSON" as const,
              },
              roles: [actor],
              sessionId: randomUUID(),
              method: "PASSKEY",
              verifiedAt: new Date(),
              recoveryRequired: false,
              automation: false,
              via: "cookie",
            },
    },
    undefined,
    null,
    lookup,
  );
  const call = async (path = "", body?: unknown, method = "POST") =>
    app.request(`/api/v1/admin/app-routes${path}`, {
      method: body === undefined ? "GET" : method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  /** Later requests come from someone with this role (the same person). */
  const actAs = (next: string | null) => {
    actor = next;
  };
  return {
    call,
    published: latest,
    versions,
    revisions,
    actAs,
    record: () => record,
    applicationSlugs,
    failNextWrite,
  };
}
