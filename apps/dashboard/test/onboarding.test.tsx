import { expect, test } from "bun:test";
import { parseOnboarding } from "../src/features/onboarding/client";
import { setupStatus, visibleSetupItems } from "../src/features/onboarding/model";
import {
  atPath,
  availableTopics,
  buildPlan,
  dismissBetween,
  paragraphs,
  seek,
} from "../src/features/onboarding/tour-plan";
import {
  closingTopic,
  tourTopics,
  type TourFacts,
  type TourNeed,
} from "../src/features/onboarding/tour-topics";

const facts: TourFacts = {
  admin: false,
  suffixes: { wan: "apps.hsulab.net", internal: "int.hsulab.net" },
  github: { organization: "ncku-hsulab", invites: true },
};
const access = (granted: TourNeed[]) => (need: TourNeed) => granted.includes(need);
const ids = (granted: TourNeed[]) =>
  availableTopics(tourTopics, access(granted)).map((topic) => topic.id);

test("setup status follows what the account really has", () => {
  expect(setupStatus("passkey", {})).toBe("unknown");
  expect(setupStatus("passkey", { passkeys: 0 })).toBe("todo");
  expect(setupStatus("passkey", { passkeys: 2 })).toBe("done");
  expect(setupStatus("authenticator", { mfa: { available: false, totpEnabled: false } })).toBe(
    "unavailable",
  );
  expect(setupStatus("authenticator", { mfa: { available: true, totpEnabled: false } })).toBe(
    "todo",
  );
  expect(setupStatus("authenticator", { mfa: { available: true, totpEnabled: true } })).toBe(
    "done",
  );
  const providers = [
    { provider: "github" as const, configured: true },
    { provider: "discord" as const, configured: false },
  ];
  expect(setupStatus("linked", { providers, linked: [] })).toBe("todo");
  // Only providers the server offers count; an unoffered one cannot hold the item open.
  expect(setupStatus("linked", { providers, linked: ["github"] })).toBe("done");
  expect(setupStatus("nas", { nas: { configured: true, status: "APPLYING" } })).toBe("unavailable");
  expect(setupStatus("nas", { nas: { configured: true, status: "ACTIVE" } })).toBe("done");
  // NAS is listed only for people who have an account there.
  const keys = (nas?: { configured: boolean; status: null | "ACTIVE" }) =>
    visibleSetupItems({ nas }).map((item) => item.key);
  expect(keys({ configured: true, status: null })).toEqual(["passkey", "authenticator", "linked"]);
  expect(keys({ configured: true, status: "ACTIVE" })).toContain("nas");
});

test("the onboarding response is checked at the browser boundary", () => {
  const valid = {
    version: 2,
    show: true,
    outcome: null,
    github: { organization: "ncku-hsulab", invites: true },
    appRouteSuffix: "apps.hsulab.net",
    appRouteInternalSuffix: "int.hsulab.net",
  };
  expect(parseOnboarding(valid)).toEqual(valid);
  expect(() => parseOnboarding({ ...valid, outcome: "skipped" })).toThrow();
  expect(() => parseOnboarding({ ...valid, github: null })).toThrow();
  expect(() => parseOnboarding({ ...valid, appRouteInternalSuffix: 3 })).toThrow();
});

test("topics follow what the person may use", () => {
  expect(ids([])).toEqual(["apps", "security"]);
  // Members who own apps get the lab services; mailbox and NAS only with access.
  expect(ids(["services", "mailbox"])).toEqual([
    "apps",
    "services",
    "routes",
    "mailbox",
    "security",
  ]);
  expect(ids(["services", "admin", "mailbox", "nas"])).toEqual([
    "apps",
    "services",
    "routes",
    "mailbox",
    "security",
    "nas",
    "admin",
  ]);
});

test("the plan keeps only steps for this screen and the chosen topics", () => {
  const desktop = buildPlan(tourTopics, {
    allows: access(["services", "admin"]),
    viewport: "desktop",
    facts,
  });
  const mobile = buildPlan(tourTopics, {
    allows: access(["services", "admin"]),
    viewport: "mobile",
    facts,
  });
  const adminDesktop = desktop.filter((step) => step.topic === "admin");
  const adminMobile = mobile.filter((step) => step.topic === "admin");
  expect(adminDesktop.map((step) => step.anchors[0])).toEqual([
    "nav-admin-users",
    "nav-admin-mailboxes",
    "nav-admin-system",
  ]);
  // Phones have no sidebar: the admin pages are one step on the 管理 tab.
  expect(adminMobile.map((step) => step.anchors[0])).toEqual(["nav-services"]);
  expect(adminMobile[0]).toMatchObject({ position: 1, count: 1 });
  expect(desktop.some((step) => step.topic === "mailbox" || step.topic === "nas")).toBe(false);

  const one = buildPlan([...tourTopics, closingTopic], {
    allows: access(["services"]),
    viewport: "desktop",
    facts,
    only: ["routes"],
  });
  expect(new Set(one.map((step) => step.topic))).toEqual(new Set(["routes"]));
  expect(one.map((step) => `${step.position}/${step.count}`)).toEqual([
    "1/5",
    "2/5",
    "3/5",
    "4/5",
    "5/5",
  ]);
  // Leaving the tour inside the new-route form goes back to the list.
  expect(one.find((step) => step.anchors[0] === "route-host")?.exitTo).toBe("/admin/routes");
});

test("copy states the server's facts, escaped", () => {
  const plan = buildPlan(tourTopics, {
    allows: access(["services"]),
    viewport: "desktop",
    facts: { ...facts, github: { organization: "<b>lab</b>", invites: true } },
  });
  const ingress = plan.find((step) => step.anchors[0] === "route-ingress")!;
  expect(ingress.html).toContain("名稱.int.hsulab.net");
  expect(ingress.html).toContain("名稱.apps.hsulab.net");
  const linked = plan.find((step) => step.anchors[0] === "security-linked")!;
  expect(linked.html).toContain("&lt;b&gt;lab&lt;/b&gt;");
  expect(linked.html).not.toContain("<b>");
  const noInvites = buildPlan(tourTopics, {
    allows: access([]),
    viewport: "desktop",
    facts: { ...facts, github: { organization: "x", invites: false } },
  }).find((step) => step.anchors[0] === "security-linked")!;
  expect(noInvites.html).not.toContain("組織");
  expect(paragraphs("一\n\n二")).toBe("<p>一</p><p>二</p>");
});

test("steps whose anchor never shows are skipped, both ways", async () => {
  const present = new Set([0, 3]);
  const probe = async (index: number) => present.has(index);
  expect(await seek(1, 1, 5, probe)).toBe(3);
  expect(await seek(4, 1, 5, probe)).toBeNull();
  expect(await seek(2, -1, 5, probe)).toBe(0);
  expect(await seek(-1, -1, 5, probe)).toBeNull();
});

test("a revealed tab or panel is undone only when the next step does not need it", () => {
  const step = (reveal?: { click: string; dismiss?: string }) =>
    ({ reveal }) as Parameters<typeof dismissBetween>[0];
  const panel = { click: "calendar-sync", dismiss: "panel-close" };
  expect(dismissBetween(step(panel), step(panel))).toBeNull();
  expect(dismissBetween(step(panel), step())).toBe("panel-close");
  expect(dismissBetween(step(panel), undefined)).toBe("panel-close");
  expect(dismissBetween(step(), step(panel))).toBeNull();
});

test("a step's page counts as open when its path and query match", () => {
  expect(atPath("/admin/routes", { pathname: "/admin/routes/", search: "" })).toBe(true);
  expect(atPath("/admin/routes/new", { pathname: "/admin/routes", search: "" })).toBe(false);
  expect(
    atPath("/workspace/content?kind=blog", {
      pathname: "/workspace/content",
      search: "?kind=blog&q=x",
    }),
  ).toBe(true);
  expect(
    atPath("/workspace/content?kind=blog", {
      pathname: "/workspace/content",
      search: "?kind=news",
    }),
  ).toBe(false);
});
