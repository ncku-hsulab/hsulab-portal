import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Hono } from "hono";
import { answerChange } from "../src/features/app-routes/change-response.ts";
import { Prisma } from "../src/generated/prisma/client.ts";
import { desiredConfig } from "../src/features/app-routes/config-compiler.ts";
import {
  routeInfraOwnerAllowed,
  uniqueViolationKind,
} from "../src/features/app-routes/route-changes.ts";
import {
  routeAddress,
  routeHost,
  routeSlug,
  routeUrl,
  zoneParent,
  type RouteSuffixes,
} from "../src/features/app-routes/suffixes.ts";
import { applicationData, type RouteInput } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import { env, harness, input } from "./app-route-harness.ts";

const EXTERNAL = "wiki.example.org";
const plain: RouteSuffixes = { wan: "apps.hsulab.test", internal: "int.hsulab.test", infra: null };
const withInfra: RouteSuffixes = { ...plain, infra: "infra.hsulab.test" };
const route = { hostnameLabel: "pve", ingress: "WAN" as const, customHost: null, namespace: "" };

const p2002 = (target: unknown) =>
  new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "7.10.0",
    meta: { target },
  });

test("an INFRA route with no INFRA suffix has no address and never falls back to the LAB suffix", () => {
  const infra = { ...route, zone: "INFRA" as const };
  assert.equal(zoneParent(plain, infra), null);
  assert.equal(routeAddress(plain, infra), null);
  // Not even with a custom domain: INFRA is not served until its suffix is configured.
  assert.equal(routeAddress(plain, { ...infra, customHost: EXTERNAL }), null);
  assert.equal(routeHost(plain, infra), "");
  assert.equal(routeAddress(withInfra, infra), "pve.infra.hsulab.test");
});

test("LAB and MEMBER names are unchanged by the zones", () => {
  assert.equal(routeAddress(plain, { ...route, zone: "LAB" }), "pve.apps.hsulab.test");
  assert.equal(
    routeAddress(plain, { ...route, ingress: "INTERNAL", zone: "MEMBER", namespace: "shixuan" }),
    "pve.shixuan.int.hsulab.test",
  );
});

test("LAB keeps route-<label>; MEMBER and INFRA slugs come from the route id", () => {
  assert.equal(routeSlug({ id: randomUUID(), hostnameLabel: "pve", zone: "LAB" }), "route-pve");
  const id = randomUUID();
  const member = routeSlug({ id, hostnameLabel: "x", zone: "MEMBER" });
  assert.match(member, /^route--[0-9a-f]{12}$/);
  // Stable: a rename does not move the app's slug (only a zone change does).
  assert.equal(routeSlug({ id, hostnameLabel: "renamed", zone: "MEMBER" }), member);
});

test("a member `infra` route and an INFRA route with the same label get different slugs", () => {
  // Under the old scheme both were `route-infra-x`.
  const member = routeSlug({ id: randomUUID(), hostnameLabel: "x", zone: "MEMBER" });
  const infra = routeSlug({ id: randomUUID(), hostnameLabel: "x", zone: "INFRA" });
  assert.notEqual(member, infra);
});

test("ns/label splits cannot clash: the id, not the joined names, is the slug", () => {
  // Under the old scheme `a-b`+`c` and `a`+`b-c` both gave `route-a-b-c`.
  const first = routeSlug({ id: randomUUID(), hostnameLabel: "c", zone: "MEMBER" });
  const second = routeSlug({ id: randomUUID(), hostnameLabel: "b-c", zone: "MEMBER" });
  assert.notEqual(first, second);
});

test("no non-LAB slug can equal a LAB slug (a LAB label never starts with a dash)", () => {
  const lab = ["a", "infra-x", "a-b-c", "route--x", "0-9"].map((label) =>
    routeSlug({ id: randomUUID(), hostnameLabel: label, zone: "LAB" }),
  );
  for (const zone of ["MEMBER", "INFRA"] as const) {
    const slug = routeSlug({ id: randomUUID(), hostnameLabel: "a", zone });
    assert.ok(slug.startsWith("route--"));
    assert.ok(!lab.includes(slug));
  }
});

test("a unique clash is named by its target: the app's slug is its own answer", () => {
  assert.equal(uniqueViolationKind(p2002(["slug"])), "slug_exists");
  assert.equal(uniqueViolationKind(p2002("Application_slug_key")), "slug_exists");
  assert.equal(
    uniqueViolationKind(p2002(["zone", "namespace", "hostnameLabel"])),
    "hostname_exists",
  );
  assert.equal(uniqueViolationKind(p2002(["customHost"])), "hostname_exists");
  assert.equal(uniqueViolationKind(p2002("AppRoute_customHost_key")), "hostname_exists");
  assert.equal(uniqueViolationKind(p2002(undefined)), "hostname_exists");
});

test("an INFRA route's owner must be an active administrator, a person or the admin role", async () => {
  const as = (user: unknown) => ({ user: { findUnique: async () => user } }) as never;
  const admin = {
    status: "ACTIVE",
    roles: [{ role: { key: "member" } }, { role: { key: "admin" } }],
  };
  assert.equal(await routeInfraOwnerAllowed(as(admin), { personId: "p", roleKey: null }), true);
  assert.equal(
    await routeInfraOwnerAllowed(as({ status: "ACTIVE", roles: [{ role: { key: "member" } }] }), {
      personId: "p",
      roleKey: null,
    }),
    false,
    "a member is not an administrator",
  );
  assert.equal(
    await routeInfraOwnerAllowed(as({ ...admin, status: "DISABLED" }), {
      personId: "p",
      roleKey: null,
    }),
    false,
    "an administrator who is not active does not own infrastructure",
  );
  assert.equal(await routeInfraOwnerAllowed(as(null), { personId: "gone", roleKey: null }), false);
  assert.equal(await routeInfraOwnerAllowed(as(admin), { personId: null, roleKey: null }), false);
  assert.equal(await routeInfraOwnerAllowed(as(null), { personId: null, roleKey: "admin" }), true);
  assert.equal(
    await routeInfraOwnerAllowed(as(null), { personId: null, roleKey: "team:x" }),
    false,
  );
});

test("the INFRA suffix may not equal or overlap the route suffixes", () => {
  for (const infra of ["apps.hsulab.test", "x.apps.hsulab.test", "hsulab.test"])
    assert.throws(() => readConfig({ ...env, APP_ROUTE_INFRA_SUFFIX: infra }), /overlap/, infra);
  assert.throws(
    () =>
      readConfig({
        ...env,
        APP_ROUTE_INFRA_SUFFIX: "apps.hsulab.test",
        APP_ROUTE_INTERNAL_SUFFIX: "int.hsulab.test",
      }),
    /overlap/,
  );
  // A label that only ends the same way is not under the suffix.
  assert.equal(
    readConfig({ ...env, APP_ROUTE_INFRA_SUFFIX: "xapps.hsulab.test" }).APP_ROUTE_INFRA_SUFFIX,
    "xapps.hsulab.test",
  );
  assert.equal(
    readConfig({
      ...env,
      APP_ROUTE_INFRA_SUFFIX: "infra.hsulab.test",
      APP_ROUTE_INTERNAL_SUFFIX: "int.hsulab.test",
    }).APP_ROUTE_INFRA_SUFFIX,
    "infra.hsulab.test",
  );
});

test("an INFRA route without its suffix is left out of the signed configuration", async () => {
  const h = harness({ APP_ROUTE_INFRA_SUFFIX: "infra.hsulab.test" }, "admin");
  const created = await h.call("", { ...input, zone: "INFRA", access: "SSO" });
  assert.equal(created.status, 200);
  const record = h.record()!;
  const db = {
    upstreamNetwork: { findMany: async () => [{ cidr: "10.71.0.0/16" }] },
    personalPrefix: { findMany: async () => [] },
    appRoute: { findMany: async () => [record] },
  } as never;
  const served = await desiredConfig(db, { ...withInfra, internal: withInfra.internal });
  assert.deepEqual(
    served.routes.map((item) => item.host),
    ["example.infra.hsulab.test"],
  );
  assert.equal(served.infraSuffix, "infra.hsulab.test");

  const unset = await desiredConfig(db, { ...plain, internal: plain.internal });
  assert.deepEqual(unset.routes, [], "never under the LAB suffix");
  assert.equal("infraSuffix" in unset, false);
});

test("only administrators rename or re-address a LAB or INFRA route; the owner keeps the rest", async () => {
  // The harness holds one route: each zone gets its own.
  for (const zone of ["LAB", "INFRA"] as const) {
    const h = harness({ APP_ROUTE_INFRA_SUFFIX: "infra.hsulab.test" }, "admin");
    const created = await (
      await h.call("", { ...input, zone, access: zone === "INFRA" ? "SSO" : "PUBLIC" })
    ).json();
    assert.equal(created.zone, zone);
    const { id } = created;

    h.actAs("member");
    for (const patch of [
      { hostnameLabel: "renamed" },
      { ingress: "INTERNAL" as const },
      { customHost: EXTERNAL },
    ]) {
      const denied = await h.call(`/${id}`, { expectedRevision: 1, ...patch }, "PATCH");
      assert.equal(denied.status, 403, `${zone} ${JSON.stringify(patch)}`);
      assert.deepEqual(await denied.json(), { error: "zone_admin_only" });
    }
    // The owner's other fields still change.
    const kept = await h.call(`/${id}`, { expectedRevision: 1, enabled: false }, "PATCH");
    assert.equal(kept.status, 200, zone);
    assert.equal((await kept.json()).enabled, false);

    h.actAs("admin");
    const renamed = await h.call(
      `/${id}`,
      { expectedRevision: 2, hostnameLabel: "renamed" },
      "PATCH",
    );
    assert.equal(renamed.status, 200, zone);
    const host = (await renamed.json()).hostname;
    assert.equal(host, zone === "LAB" ? "renamed.apps.hsulab.test" : "renamed.infra.hsulab.test");
  }
});

test("a member's own MEMBER route keeps its name in the owner's hands", async () => {
  const h = harness({}, "member");
  const mine = await (await h.call("", input)).json();
  assert.equal(mine.zone, "MEMBER");
  const renamed = await h.call(
    `/${mine.id}`,
    { expectedRevision: 1, hostnameLabel: "notes" },
    "PATCH",
  );
  assert.equal(renamed.status, 200);
  assert.equal((await renamed.json()).hostname, "notes.admin-2.apps.hsulab.test");
});

test("slugs: LAB keeps route-<label>; a MEMBER route gets a route-id slug; a clash is slug_exists", async () => {
  const h = harness({ APP_ROUTE_INFRA_SUFFIX: "infra.hsulab.test" }, "admin");
  assert.equal((await h.call("", { ...input, zone: "LAB", hostnameLabel: "pve" })).status, 200);
  assert.equal((await h.call("", { ...input, hostnameLabel: "pve" })).status, 200);
  assert.equal(
    (await h.call("", { ...input, zone: "INFRA", access: "SSO", hostnameLabel: "pve" })).status,
    200,
  );
  const [lab, member, infra] = h.applicationSlugs;
  assert.equal(lab, "route-pve");
  assert.match(member!, /^route--[0-9a-f]{12}$/);
  assert.match(infra!, /^route--[0-9a-f]{12}$/);
  assert.notEqual(member, infra);

  h.failNextWrite(p2002(["slug"]));
  const clash = await h.call("", { ...input, hostnameLabel: "other" });
  assert.equal(clash.status, 409);
  assert.deepEqual(await clash.json(), { error: "slug_exists" });

  h.failNextWrite(p2002(["zone", "namespace", "hostnameLabel"]));
  const taken = await h.call("", { ...input, hostnameLabel: "other" });
  assert.equal(taken.status, 409);
  assert.deepEqual(await taken.json(), { error: "hostname_exists" });
});

test("a route with no zone is MEMBER for everyone, administrators included", async () => {
  for (const role of ["member", "admin"] as const) {
    const created = await (await harness({}, role).call("", input)).json();
    assert.equal(created.zone, "MEMBER", role);
  }
});

test("moving a route into INFRA changes its slug with its zone", async () => {
  const h = harness({ APP_ROUTE_INFRA_SUFFIX: "infra.hsulab.test" }, "admin");
  const lab = await (await h.call("", { ...input, zone: "LAB" })).json();
  assert.equal(h.applicationSlugs.at(-1), "route-example");
  const moved = await h.call(
    `/${lab.id}`,
    { expectedRevision: 1, zone: "INFRA", access: "SSO" },
    "PATCH",
  );
  assert.equal(moved.status, 200);
  assert.equal((await moved.json()).hostname, "example.infra.hsulab.test");
  assert.match(h.applicationSlugs.at(-1)!, /^route--[0-9a-f]{12}$/);
});

test("a renamed LAB route keeps its slug; a new LAB route with the old name falls back to its id slug", async () => {
  const h = harness({}, "admin");
  const first = await (await h.call("", { ...input, zone: "LAB", hostnameLabel: "a" })).json();
  assert.equal(h.applicationSlugs.at(-1), "route-a");
  const renamed = await h.call(
    `/${first.id}`,
    { expectedRevision: 1, hostnameLabel: "b" },
    "PATCH",
  );
  assert.equal(renamed.status, 200);
  assert.equal((await renamed.json()).hostname, "b.apps.hsulab.test");
  assert.equal(h.applicationSlugs.length, 1, "a rename writes no slug");

  const again = await h.call("", { ...input, zone: "LAB", hostnameLabel: "a" });
  assert.equal(again.status, 200, "the natural slug route-a is held by the renamed route");
  assert.equal((await again.json()).hostname, "a.apps.hsulab.test");
  assert.match(h.applicationSlugs.at(-1)!, /^route--[0-9a-f]{12}$/);
});

test("an INFRA owner refusal answers 409 infra_owner_admin_only; the zone refusals stay 403", async () => {
  const app = new Hono();
  for (const problem of ["infra_owner_admin_only", "zone_admin_only", "zone_unavailable"] as const)
    app.get(`/${problem}`, (c) =>
      answerChange(c, { ok: false, kind: "invalid", problem }, withInfra),
    );
  const status = async (problem: string) => (await app.request(`/${problem}`)).status;
  assert.equal(await status("infra_owner_admin_only"), 409);
  assert.equal(await status("zone_admin_only"), 403);
  assert.equal(await status("zone_unavailable"), 400);
});

test("no link is ever built from an empty host: an unaddressed INFRA route has no URL", () => {
  const infra = { ...route, zone: "INFRA" as const };
  assert.equal(routeUrl(plain, infra), null);
  assert.equal(routeUrl(plain, { ...infra, customHost: EXTERNAL }), null);
  assert.equal(routeUrl(withInfra, infra), "https://pve.infra.hsulab.test/");
  assert.equal(routeUrl(plain, { ...route, zone: "LAB" }), "https://pve.apps.hsulab.test/");

  // The Portal app's stored URL: empty, not `https:///`, when the route has no address.
  const app = (zoneValue: "INFRA" | "LAB") =>
    applicationData(
      {
        name: "PVE",
        category: "基礎建設",
        zone: zoneValue,
        hostnameLabel: "pve",
        ingress: "WAN",
        customHost: null,
        namespace: "",
        enabled: true,
        listed: false,
        access: { mode: "SIGN_IN", members: { enabled: true, rolesOnly: false } },
      } as unknown as RouteInput,
      plain,
    ).url;
  assert.equal(app("INFRA"), "");
  assert.equal(app("LAB"), "https://pve.apps.hsulab.test/");
});

test("the signed configuration never carries an empty host", async () => {
  const h = harness({ APP_ROUTE_INFRA_SUFFIX: "infra.hsulab.test" }, "admin");
  await h.call("", { ...input, zone: "INFRA", access: "SSO" });
  const record = h.record()!;
  for (const routeSuffixes of [plain, withInfra]) {
    const db = {
      upstreamNetwork: { findMany: async () => [{ cidr: "10.71.0.0/16" }] },
      personalPrefix: { findMany: async () => [] },
      appRoute: { findMany: async () => [record] },
    } as never;
    const config = await desiredConfig(db, { ...routeSuffixes, internal: routeSuffixes.internal });
    assert.ok(config.routes.every((item) => item.host !== ""));
  }
});
