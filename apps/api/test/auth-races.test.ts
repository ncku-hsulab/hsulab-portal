import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { applyEmailChange } from "../src/features/account/email-change.ts";
import {
  checkEmailCode,
  consumeEmailCode,
  issueEmailCode,
} from "../src/features/auth/email-code.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";
import { fakeRateLimitBuckets } from "./fake-rate-limit.ts";
import type { Mailer } from "../src/lib/mail.ts";
import { codeDigest, sessionCookieName, sessionDigest } from "../src/lib/security.ts";

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

/** Prisma-like filter matching for the handful of operators these routes use. */
function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return (condition as Where[]).some((part) => matches(row, part));
    const value = row[key];
    if (condition !== null && typeof condition === "object" && !(condition instanceof Date)) {
      const ops = condition as Record<string, unknown>;
      if ("gt" in ops && !((value as number | Date) > (ops.gt as number | Date))) return false;
      if ("lt" in ops && !((value as number | Date) < (ops.lt as number | Date))) return false;
      if ("not" in ops && value === ops.not) return false;
      return true;
    }
    if (condition instanceof Date) return value instanceof Date && +value === +condition;
    return (value ?? null) === condition;
  });
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * An in-memory stand-in for the models these flows touch. Row locks taken with
 * `SELECT … FROM "User" … FOR UPDATE/SHARE` are held until the transaction ends, so tests
 * can show which requests serialize; every operation yields so requests interleave.
 */
function fakeDb() {
  const users = new Map<string, Row>();
  const emailChallenges: Row[] = [];
  const auditEvents: Row[] = [];
  const mfaChallenges: Row[] = [];
  const signInBlocks: Row[] = [];
  const sessions: Row[] = [];
  const log: string[] = [];
  let recoveryAttempts = 0;
  const locks = new Map<string, { owner: object; waiting: Array<() => void> }>();

  async function lock(owner: object, id: string) {
    for (;;) {
      const held = locks.get(id);
      if (!held) {
        locks.set(id, { owner, waiting: [] });
        return;
      }
      if (held.owner === owner) return;
      await new Promise<void>((resolve) => held.waiting.push(resolve));
    }
  }
  function unlockAll(owner: object) {
    for (const [id, held] of locks)
      if (held.owner === owner) {
        locks.delete(id);
        for (const wake of held.waiting) wake();
      }
  }

  const where = (args: { where?: Where } | undefined) => args?.where ?? {};
  const models = {
    user: {
      async findFirst(args: { where: Where }) {
        await tick();
        return [...users.values()].find((user) => matches(user, args.where)) ?? null;
      },
      async findUnique(args: { where: { id: string } }) {
        await tick();
        return users.get(args.where.id) ?? null;
      },
      async findUniqueOrThrow(args: { where: { id: string } }) {
        await tick();
        const user = users.get(args.where.id);
        if (!user) throw new Error("not found");
        return user;
      },
      async update(args: { where: Where & { id: string }; data: Row }) {
        await tick();
        log.push("user.update");
        const user = users.get(args.where.id);
        if (!user || !matches(user, args.where)) throw new Error("not found");
        Object.assign(user, args.data);
        return { ...user, roles: [] };
      },
    },
    emailChallenge: {
      async findFirst(args: { where: Where }) {
        await tick();
        return (
          emailChallenges
            .filter((row) => matches(row, args.where))
            .sort((a, b) => +(b.createdAt as Date) - +(a.createdAt as Date))[0] ?? null
        );
      },
      async count(args: { where: Where }) {
        await tick();
        return emailChallenges.filter((row) => matches(row, args.where)).length;
      },
      async create(args: { data: Row }) {
        await tick();
        const row = { attempts: 0, consumedAt: null, createdAt: new Date(), ...args.data };
        emailChallenges.push(row);
        return row;
      },
      async updateMany(args: { where: Where; data: Row }) {
        await tick();
        log.push("emailChallenge.updateMany");
        const rows = emailChallenges.filter((row) => matches(row, args.where));
        for (const row of rows)
          for (const [key, value] of Object.entries(args.data))
            row[key] =
              value && typeof value === "object" && "increment" in value
                ? (row[key] as number) + (value.increment as number)
                : value;
        return { count: rows.length };
      },
    },
    auditEvent: {
      async count(args: { where: Where }) {
        await tick();
        return auditEvents.filter((row) => matches(row, args.where)).length;
      },
      async create(args: { data: Row }) {
        await tick();
        auditEvents.push({ createdAt: new Date(), ...args.data });
        return {};
      },
    },
    session: {
      async findUnique(args: { where: { tokenHash: string } }) {
        await tick();
        const session = sessions.find((row) => row.tokenHash === args.where.tokenHash);
        if (!session) return null;
        return { ...session, user: { ...users.get(session.userId as string), roles: [] } };
      },
      async updateMany(args: { where: Where; data: Row }) {
        await tick();
        log.push("session.updateMany");
        const { user: _user, id, ...rest } = args.where;
        const rows = sessions.filter(
          (row) =>
            matches(row, rest) &&
            (id === undefined ||
              (typeof id === "object" && id !== null ? row.id !== (id as Row).not : row.id === id)),
        );
        for (const row of rows) Object.assign(row, args.data);
        return { count: rows.length };
      },
    },
    totpCredential: {
      async findUnique() {
        await tick();
        return { confirmedAt: new Date(), secretCiphertext: "x", lastUsedStep: null };
      },
    },
    recoveryCode: {
      async updateMany() {
        await tick();
        recoveryAttempts++;
        return { count: 0 };
      },
    },
    mfaChallenge: {
      async deleteMany(args: { where: Where }) {
        await tick();
        log.push("mfaChallenge.deleteMany");
        const before = mfaChallenges.length;
        for (let index = mfaChallenges.length - 1; index >= 0; index--)
          if (matches(mfaChallenges[index] as Row, where(args))) mfaChallenges.splice(index, 1);
        return { count: before - mfaChallenges.length };
      },
    },
    emailChange: {
      async updateMany(args: { where: Where }) {
        await tick();
        return { count: args.where.id ? 1 : 0 };
      },
    },
    // Sign-in protection: no trusted networks; blocks kept in memory.
    trustedNetwork: {
      async findMany() {
        return [];
      },
    },
    signInBlock: {
      async findFirst(args: { where: { kind: string; subject: string } }) {
        const now = Date.now();
        return (
          signInBlocks.find(
            (row) =>
              row.kind === args.where.kind &&
              row.subject === args.where.subject &&
              !row.clearedAt &&
              (row.expiresAt as Date).getTime() > now,
          ) ?? null
        );
      },
      async count(args: { where: { kind: string; subject: string } }) {
        return signInBlocks.filter(
          (row) => row.kind === args.where.kind && row.subject === args.where.subject,
        ).length;
      },
      async create(args: { data: Row }) {
        const row = { id: randomUUID(), firstSeenAt: new Date(), clearedAt: null, ...args.data };
        signInBlocks.push(row);
        return row;
      },
      async update(args: { where: { id: string } }) {
        return signInBlocks.find((row) => row.id === args.where.id);
      },
    },
  };

  const rateLimits = fakeRateLimitBuckets();
  function client(owner: object) {
    return {
      ...models,
      async $executeRaw() {
        return 0;
      },
      async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
        const limited = rateLimits(strings, ...values);
        if (limited) return limited;
        const sql = strings.join("?");
        if (/FROM "User"/.test(sql) && /FOR (UPDATE|SHARE)/.test(sql)) {
          const id = values[0] as string;
          log.push(`lock user ${/FOR SHARE/.test(sql) ? "share" : "update"}`);
          await lock(owner, id);
          await tick();
          const user = users.get(id);
          return user ? [user] : [];
        }
        return [];
      },
    };
  }

  const db = {
    ...client({}),
    // Strong-factor lookups for a recent email sign-in: no passkey, and no 2FA-enabled identity.
    passkeyCredential: {
      async count() {
        return 0;
      },
    },
    externalIdentity: {
      async count() {
        return 0;
      },
    },
    async $transaction(work: unknown) {
      if (Array.isArray(work)) return Promise.all(work);
      const owner = {};
      try {
        return await (work as (tx: unknown) => Promise<unknown>)(client(owner));
      } finally {
        unlockAll(owner);
      }
    },
  };
  return {
    db: db as unknown as Db,
    users,
    emailChallenges,
    auditEvents,
    mfaChallenges,
    sessions,
    log,
    lock,
    unlockAll,
    recoveryAttempts: () => recoveryAttempts,
  };
}

const config = readConfig({
  DATABASE_URL: "postgresql://localhost/unused",
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "x".repeat(32),
});

function recordingMailer() {
  const sent: { to: string; code: string }[] = [];
  const mailer: Mailer = {
    async sendCode(to, code) {
      sent.push({ to, code });
    },
    async sendNotice() {},
  };
  return { sent, mailer };
}

function seedUser(fake: ReturnType<typeof fakeDb>, status = "ACTIVE") {
  const id = randomUUID();
  const user = {
    id,
    username: `user-${id.slice(0, 8)}`,
    email: `${id.slice(0, 8)}@hsulab.test`,
    displayName: "Test",
    status,
    emailVerifiedAt: new Date(),
    mfaRecoveryRequired: false,
  };
  fake.users.set(id, user);
  return user;
}

function signedInSession(fake: ReturnType<typeof fakeDb>, userId: string) {
  const token = randomUUID();
  fake.sessions.push({
    id: randomUUID(),
    userId,
    tokenHash: sessionDigest(token),
    authMethod: "EMAIL",
    factor: "PASSKEY",
    verifiedAt: new Date(Date.now() - 3_600_000),
    expiresAt: new Date(Date.now() + 86_400_000),
    revokedAt: null,
    recoveryOnly: false,
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}

/** Ages every code of the account past the one-minute cooldown. */
function pastCooldown(fake: ReturnType<typeof fakeDb>) {
  for (const row of fake.emailChallenges)
    row.createdAt = new Date(+(row.createdAt as Date) - 61_000);
}

test("parallel wrong authenticator / recovery codes cannot exceed five per window", async () => {
  const fake = fakeDb();
  const user = seedUser(fake);
  const cookie = signedInSession(fake, user.id);
  const app = createApp({ config, db: fake.db, mailer: recordingMailer().mailer });
  const responses = await Promise.all(
    Array.from({ length: 30 }, () =>
      app.request("/api/v1/me/reauth/mfa/verify", {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN, cookie, "content-type": "application/json" },
        body: JSON.stringify({ recoveryCode: "wrong-code-1" }),
      }),
    ),
  );
  const statuses = responses.map((response) => response.status);
  assert.equal(fake.recoveryAttempts(), 5, "only five attempts reach the factor check");
  assert.equal(statuses.filter((status) => status === 400).length, 5);
  assert.equal(statuses.filter((status) => status === 429).length, 25);
  assert.equal(
    fake.auditEvents.filter((row) => row.action === "auth.reauth" && row.outcome === "failure")
      .length,
    5,
    "each failure is recorded in the attempt's own committed transaction",
  );
});

test("a code issued during an email change goes to the new address", async () => {
  const fake = fakeDb();
  const user = seedUser(fake);
  const oldEmail = user.email;
  const { sent, mailer } = recordingMailer();
  // The change holds the user row: the issue waits, then reads the address it commits.
  const change = {};
  await fake.lock(change, user.id);
  const issuing = issueEmailCode(fake.db, config, mailer, user.id, "SIGN_IN");
  await tick();
  await tick();
  assert.equal(fake.emailChallenges.length, 0, "the issue waits for the user row");
  user.email = "new@hsulab.test";
  fake.unlockAll(change);
  assert.equal(await issuing, "sent");
  assert.deepEqual(
    sent.map((row) => row.to),
    ["new@hsulab.test"],
  );
  assert.equal(fake.emailChallenges[0]?.email, "new@hsulab.test");
  assert.notEqual(oldEmail, "new@hsulab.test");
  assert.equal(fake.log[0], "lock user share", "the user row is locked before challenges");
});

test("disabled accounts get no sign-in code and only active ones get re-verification codes", async () => {
  const fake = fakeDb();
  const { sent, mailer } = recordingMailer();
  const disabled = seedUser(fake, "DISABLED");
  const pending = seedUser(fake, "PENDING");
  assert.equal(await issueEmailCode(fake.db, config, mailer, disabled.id, "SIGN_IN"), "ineligible");
  assert.equal(await issueEmailCode(fake.db, config, mailer, pending.id, "REAUTH"), "ineligible");
  assert.equal(await issueEmailCode(fake.db, config, mailer, pending.id, "SIGN_IN"), "sent");
  assert.deepEqual(
    sent.map((row) => row.to),
    [pending.email],
  );
});

test("codes only verify for their own purpose and the account's current address", async () => {
  const fake = fakeDb();
  const user = seedUser(fake);
  const challenge = (row: Row) => {
    const id = randomUUID();
    fake.emailChallenges.push({
      id,
      userId: user.id,
      codeHash: codeDigest(config.OTP_SECRET, id, "12345678"),
      attempts: 0,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(),
      ...row,
    });
    return id;
  };
  const check = (purpose: "SIGN_IN" | "REAUTH") =>
    checkEmailCode(fake.db, config, user, purpose, "12345678");

  // Rows from before this change (no purpose / address) are never accepted.
  challenge({ purpose: null, email: null });
  assert.equal(await check("SIGN_IN"), null);
  assert.equal(await check("REAUTH"), null);
  challenge({ purpose: "SIGN_IN", email: null });
  assert.equal(await check("SIGN_IN"), null);
  fake.emailChallenges.length = 0;

  const signIn = challenge({ purpose: "SIGN_IN", email: user.email });
  assert.equal(await check("REAUTH"), null, "a sign-in code does not re-verify");
  assert.equal(await check("SIGN_IN"), signIn);
  fake.emailChallenges.length = 0;
  challenge({ purpose: "REAUTH", email: user.email });
  assert.equal(await check("SIGN_IN"), null, "a re-verification code does not sign in");
  fake.emailChallenges.length = 0;

  // Checked while the address was current, then the address changed before consumption.
  const raced = challenge({ purpose: "SIGN_IN", email: user.email });
  assert.equal(await check("SIGN_IN"), raced);
  user.email = "changed@hsulab.test";
  const consumed = await fake.db.$transaction((tx) =>
    consumeEmailCode(tx, { challengeId: raced, userId: user.id, purpose: "SIGN_IN" }),
  );
  assert.equal(consumed, false, "a code mailed to the previous address is refused");
  assert.equal(await check("SIGN_IN"), null);
  const lockFirst = fake.log.indexOf("lock user update");
  assert.ok(lockFirst >= 0 && lockFirst < fake.log.lastIndexOf("emailChallenge.updateMany"));
});

test("anonymous sign-in requests cannot use up or burn re-verification codes", async () => {
  const fake = fakeDb();
  const user = seedUser(fake);
  const cookie = signedInSession(fake, user.id);
  const { sent, mailer } = recordingMailer();
  const app = createApp({ config, db: fake.db, mailer });
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    app.request(`/api/v1${path}`, {
      method: "POST",
      headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });

  // The signed-in person asks for a re-verification code first.
  assert.equal((await post("/me/reauth/email/start", {}, { cookie })).status, 200);
  const reauthCode = sent.at(-1)?.code ?? "";
  // A stranger spends the whole public quota and guesses at the public endpoint.
  for (let count = 0; count < 10; count++) {
    assert.equal((await post("/auth/email/start", { identity: user.username })).status, 200);
    pastCooldown(fake);
  }
  assert.equal(sent.length, 11);
  assert.equal((await post("/auth/email/start", { identity: user.username })).status, 200);
  assert.equal(sent.length, 11, "the public quota is spent");
  for (let count = 0; count < 6; count++)
    assert.equal(
      (await post("/auth/email/verify", { identity: user.username, code: "00000000" })).status,
      401,
    );
  // The re-verification code still works, and the re-verification quota is untouched.
  const verified = await post("/me/reauth/email/verify", { code: reauthCode }, { cookie });
  assert.equal(verified.status, 200);
  pastCooldown(fake);
  assert.equal((await post("/me/reauth/email/start", {}, { cookie })).status, 200);
  assert.equal(sent.length, 12);
});

test("public code endpoints are limited per visitor address", async () => {
  const fake = fakeDb();
  const user = seedUser(fake);
  const { sent, mailer } = recordingMailer();
  const app = createApp({ config, db: fake.db, mailer });
  const post = (path: string, body: object) =>
    app.request(`/api/v1/auth/email/${path}`, {
      method: "POST",
      headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  for (let count = 0; count < 30; count++)
    assert.equal((await post("start", { identity: `nobody-${count}` })).status, 200);
  // Past the limit the address is blocked: the same answer, and no code is sent.
  const limited = await post("start", { identity: user.username });
  assert.equal(limited.status, 200);
  assert.equal(sent.length, 0, "a blocked address gets no code");
  // Wrong codes: past ten for one account, that account waits (the address is still blocked).
  const verify = await post("verify", { identity: user.username, code: "00000000" });
  assert.equal(verify.status, 429);
  const wait = Number(verify.headers.get("retry-after"));
  assert.ok(wait > 14 * 60 && wait <= 15 * 60, "the first block is 15 minutes");
  assert.deepEqual(await verify.json(), { error: "rate_limited", retryAfter: wait });
});

test("an email change ends a pending second step and locks the user row first", async () => {
  const fake = fakeDb();
  const user = seedUser(fake);
  fake.mfaChallenges.push({ id: randomUUID(), userId: user.id }, { id: randomUUID(), userId: "x" });
  const result = await applyEmailChange(
    fake.db,
    recordingMailer().mailer,
    {
      id: randomUUID(),
      userId: user.id,
      kind: "ADMIN",
      newEmail: "next@hsulab.test",
      oldEmail: user.email,
      requestedById: null,
    },
    null,
    null,
  );
  assert.equal(result, "changed");
  assert.deepEqual(
    fake.mfaChallenges.map((row) => row.userId),
    ["x"],
  );
  assert.equal(fake.log[0], "lock user update");
  assert.ok(fake.log.indexOf("mfaChallenge.deleteMany") > 0);
});
