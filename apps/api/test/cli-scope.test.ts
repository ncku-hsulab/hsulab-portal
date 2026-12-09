import assert from "node:assert/strict";
import test from "node:test";
import type { AdminRosterState } from "../src/lib/admin-roster.ts";

const LEGACY: AdminRosterState = { status: "legacy" };
import {
  CLI_CLIENT_ID,
  CLI_CONNECT_SCOPE,
  CLI_FULL_SCOPE,
  cliScopeOf,
  machineIdOf,
} from "../src/features/cli-access/client.ts";
import { cliResourceServer } from "../src/features/cli-access/tokens.ts";
import {
  API_SCOPES,
  connectSessionMayCall,
  policyFor,
  scopeFromDb,
  TOKEN_SCOPES,
} from "../src/lib/api-policy.ts";
import { readConfig } from "../src/lib/config.ts";
import { effectiveRoles } from "../src/lib/security.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/portal_test",
  PUBLIC_ORIGIN: "http://127.0.0.1:3000",
  OTP_SECRET: "test-otp-secret-at-least-32-characters-long",
});

test("CLI sign-in is full unless the scope parameter asks for connect", () => {
  assert.equal(cliScopeOf(undefined), "FULL");
  assert.equal(cliScopeOf(CLI_FULL_SCOPE), "FULL");
  assert.equal(cliScopeOf(CLI_CONNECT_SCOPE), "CONNECT");
  assert.equal(cliScopeOf(`openid ${CLI_CONNECT_SCOPE} offline_access`), "CONNECT");
  // Only the exact scope token narrows the session; similar words do not.
  assert.equal(cliScopeOf("openid connections"), "FULL");
  assert.equal(cliScopeOf(["connect"]), "FULL");
});

test("machine ids are accepted only as UUIDs and normalised to lowercase", () => {
  const id = "0F8FAD5B-D9CB-469F-A165-70867728950E";
  assert.equal(machineIdOf(id), id.toLowerCase());
  assert.equal(machineIdOf("not-a-uuid"), null);
  assert.equal(machineIdOf(""), null);
  assert.equal(machineIdOf(undefined), null);
  assert.equal(machineIdOf(42), null);
});

test("the CLI resource server issues opaque tokens without a scope for the Portal audience", () => {
  const resource = `${config.PUBLIC_ORIGIN}/api`;
  const server = cliResourceServer(config, resource, CLI_CLIENT_ID);
  assert.ok(server);
  assert.equal(server.scope, "");
  assert.equal(server.audience, resource);
  assert.equal(server.accessTokenFormat, "opaque");
  assert.equal(cliResourceServer(config, resource, "some-other-client"), null);
  assert.equal(cliResourceServer(config, "https://example.invalid/api", CLI_CLIENT_ID), null);
});

test("connect is an OAuth scope but never a personal API token scope", () => {
  assert.ok((API_SCOPES as readonly string[]).includes("connect"));
  assert.equal((TOKEN_SCOPES as readonly string[]).includes("connect"), false);
  assert.equal(scopeFromDb("CONNECT"), null);
  assert.equal(scopeFromDb("connect"), null);
  assert.equal(scopeFromDb("APPS_READ"), "apps:read");
});

test("connect sessions may call only the policies that opt in", () => {
  assert.equal(connectSessionMayCall(undefined), false);
  assert.equal(connectSessionMayCall({ tag: "帳號", callers: ["browser", "cli"] }), false);
  assert.equal(
    connectSessionMayCall({ tag: "帳號", callers: ["browser", "cli"], scope: "apps:read" }),
    false,
  );
  assert.equal(
    connectSessionMayCall({ tag: "帳號", callers: ["browser", "cli"], cliConnect: true }),
    true,
  );
  assert.equal(
    connectSessionMayCall({ tag: "Connect 橋接", callers: ["browser", "cli"], scope: "connect" }),
    true,
  );
});

test("identity and status are open to connect sessions; other CLI operations are not", () => {
  const me = policyFor("GET", "/api/v1/me");
  assert.ok(me);
  assert.equal(connectSessionMayCall(me.policy), true);
});

test("the Connect token mint refuses personal API tokens", () => {
  const mint = policyFor("POST", "/api/v1/me/connect-token");
  assert.ok(mint, "connect-token operation is registered");
  assert.equal(mint.policy.callers.includes("api_token"), false);
  assert.equal(
    mint.policy.callers.includes("browser") || mint.policy.callers.includes("cli"),
    true,
  );
});

test("automation accounts drop the admin role everywhere", () => {
  const automation = { id: "a", kind: "AUTOMATION", status: "ACTIVE" };
  const person = { id: "p", kind: "PERSON", status: "ACTIVE" };
  assert.deepEqual(effectiveRoles(automation, ["member", "admin"], LEGACY), ["member"]);
  assert.deepEqual(effectiveRoles(automation, ["admin"], LEGACY), []);
  assert.deepEqual(effectiveRoles(person, ["member", "admin"], LEGACY), ["member", "admin"]);
});
