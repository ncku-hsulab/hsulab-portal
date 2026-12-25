import { afterEach, beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Passkey } from "../src/api/contract";
import { joinAfterSignIn, joinLatePasskey } from "../src/features/account/lib/add-passkey";

const src = join(import.meta.dir, "../src");

test("every page adds a Passkey through useAddPasskey, so each one joins the chain", () => {
  const users = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path))
    .filter((path) => /\bregisterPasskey\b/.test(readFileSync(join(src, path), "utf8")));
  expect(users.sort()).toEqual([
    "features/account/lib/add-passkey.ts",
    "features/auth/lib/passkeys.ts",
  ]);
});

const passkey = {
  id: "11111111-1111-4111-8111-111111111111",
  nickname: null,
  provider: null,
  deviceType: "multiDevice",
  backedUp: true,
  createdAt: "2026-12-25T00:00:00.000Z",
  lastUsedAt: null,
  credentialId: "cred",
  publicKey: "cose",
  canSign: true,
} as unknown as Passkey;

const real = { fetch: globalThis.fetch, storage: globalThis.localStorage };
let stored: Map<string, string>;
let registered: Passkey[];
let joined: string[];
const joins = async ({ id }: Passkey) => {
  joined.push(id);
  return true;
};

beforeEach(() => {
  [stored, registered, joined] = [new Map(), [passkey], []];
  globalThis.localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  } as Storage;
  globalThis.fetch = (async () => Response.json(registered)) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = real.fetch;
  globalThis.localStorage = real.storage;
});

test("a Passkey added after an MFA reset joins once, after the next sign-in", async () => {
  expect(await joinAfterSignIn(passkey)).toBe(false);
  await joinLatePasskey(joins);
  await joinLatePasskey(joins);
  expect(joined).toEqual([passkey.id]);
});

test("another account that signs in here joins nothing", async () => {
  await joinAfterSignIn(passkey);
  registered = [];
  await joinLatePasskey(joins);
  expect(joined).toEqual([]);
  expect(stored.size).toBe(0);
});
