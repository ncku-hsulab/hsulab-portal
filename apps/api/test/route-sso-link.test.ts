import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { linkable, ssoLinkProblem } from "../src/features/app-routes/sso-link.ts";
import { readConfig } from "../src/lib/config.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost/unused",
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "x".repeat(32),
  WEBSITE_DIRECTORY_CLIENT_ID: "hsulab-website",
  OIDC_CLIENTS_JSON: JSON.stringify([{ client_id: "deployed-client", redirect_uris: [] }]),
});
const owner = { ownerId: randomUUID(), ownerRoleId: null };
const route = { id: randomUUID(), ssoApplicationId: null, application: owner };
const sso = (fields: Partial<Parameters<typeof ssoLinkProblem>[2]> = {}) => ({
  id: randomUUID(),
  type: "OIDC",
  slug: "grafana",
  oidcClientId: "hsulab-grafana-1234",
  appRoute: null,
  ssoRoute: null,
  ...owner,
  ...fields,
});

test("only a free, non-first-party OIDC or SAML app can be linked to a route", () => {
  assert.equal(ssoLinkProblem(config, route, sso()), null);
  assert.equal(ssoLinkProblem(config, route, sso({ type: "SAML", oidcClientId: null })), null);
  assert.equal(ssoLinkProblem(config, route, sso({ type: "BOOKMARK" })), "sso_type_mismatch");
  assert.equal(ssoLinkProblem(config, route, sso({ type: "FORWARD_AUTH" })), "sso_type_mismatch");
  assert.equal(
    ssoLinkProblem(config, route, sso({ appRoute: { id: randomUUID() } })),
    "sso_owned_by_route",
    "another route's own app is not a sign-in client",
  );
  for (const reserved of [
    sso({ slug: "nas" }),
    sso({ slug: "portal" }),
    sso({ oidcClientId: "hsulab-website" }),
    sso({ oidcClientId: "deployed-client" }),
  ])
    assert.equal(ssoLinkProblem(config, route, reserved), "reserved_application");
  assert.equal(
    ssoLinkProblem(config, route, sso({ ssoRoute: { id: randomUUID() } })),
    "sso_already_linked",
    "one sign-in app belongs to at most one route",
  );
});

test("the two apps must already share one owner; linking never moves ownership", () => {
  assert.equal(ssoLinkProblem(config, route, sso({ ownerId: randomUUID() })), "sso_owner_mismatch");
  assert.equal(
    ssoLinkProblem(config, route, sso({ ownerId: null, ownerRoleId: randomUUID() })),
    "sso_owner_mismatch",
  );
  const roleOwned = { ...route, application: { ownerId: null, ownerRoleId: "role-1" } };
  assert.equal(
    ssoLinkProblem(config, roleOwned, sso({ ownerId: null, ownerRoleId: "role-1" })),
    null,
  );
  assert.equal(ssoLinkProblem(config, roleOwned, sso()), "sso_owner_mismatch");
});

test("linking again is a no-op, a second app is refused", () => {
  const linked = sso();
  const withLink = { ...route, ssoApplicationId: linked.id };
  assert.equal(ssoLinkProblem(config, withLink, { ...linked, ssoRoute: { id: route.id } }), null);
  assert.equal(ssoLinkProblem(config, withLink, sso()), "route_has_sso");
});

test("the catalog offers only apps that could be linked", () => {
  assert.equal(linkable(config, sso()), true);
  assert.equal(linkable(config, sso({ type: "BOOKMARK" })), false);
  assert.equal(linkable(config, sso({ slug: "nas" })), false);
  assert.equal(linkable(config, sso({ ssoRoute: { id: route.id } })), false);
  assert.equal(linkable(config, sso({ appRoute: { id: route.id } })), false);
});
