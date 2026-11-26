import { expect, test } from "bun:test";
import { parseOnboarding } from "../src/features/onboarding/client";
import { setupStatus, visibleSetupItems } from "../src/features/onboarding/model";
import {
  afterRun,
  atPath,
  availableTopics,
  buildPlan,
  dismissBetween,
  emptyMemory,
  nextLabel,
  paragraphs,
  parseMemory,
  passedTopics,
  resumeIndex,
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
    version: 3,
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

test("each screen size follows its own path: phones go through the tab bar and its sheet", () => {
  const plan = (viewport: "desktop" | "mobile", granted: TourNeed[]) =>
    buildPlan(tourTopics, { allows: access(granted), viewport, facts });
  const anchors = (steps: ReturnType<typeof plan>, topic: string) =>
    steps.filter((step) => step.topic === topic).map((step) => step.anchors[0]);
  const desktop = plan("desktop", ["services", "admin"]);
  const mobile = plan("mobile", ["services", "admin"]);
  expect(anchors(desktop, "admin")).toEqual([
    "nav-admin-users",
    "nav-admin-mailboxes",
    "nav-admin-system",
  ]);
  // Phones: the 管理 tab first, then the group inside the sheet it opens.
  expect(anchors(mobile, "admin")).toEqual(["nav-services", "sheet-admin"]);
  expect(anchors(desktop, "services")[0]).toBe("nav-admin-apps");
  expect(anchors(mobile, "services").slice(0, 3)).toEqual([
    "nav-services",
    "sheet-admin-apps",
    "apps-new",
  ]);
  const tabStep = mobile.find((step) => step.anchors[0] === "nav-services")!;
  const sheetStep = mobile.find((step) => step.anchors[0] === "sheet-admin-apps")!;
  // Tapping the tab and then the entry is the way on; the sheet closes when left.
  expect(tabStep.tap && sheetStep.tap).toBe(true);
  expect(sheetStep.reveal).toEqual({ click: "nav-services", dismiss: "sheet-close" });
  // The tab's name follows the role: members see 服務, admins 管理.
  expect(tabStep.html).toContain("「服務」");
  const admin = buildPlan(tourTopics, {
    allows: access(["services", "admin"]),
    viewport: "mobile",
    facts: { ...facts, admin: true },
  });
  expect(admin.find((step) => step.anchors[0] === "nav-services")!.html).toContain("「管理」");
  // The page steps after the sheet are shared with desktop.
  expect(anchors(mobile, "routes").slice(2)).toEqual(anchors(desktop, "routes").slice(1));
  // NAS goes through 我的帳號 on both screens.
  expect(anchors(plan("desktop", ["nas"]), "nas").slice(0, 2)).toEqual([
    "nav-account",
    "account-nas",
  ]);
  expect(desktop.some((step) => step.topic === "mailbox" || step.topic === "nas")).toBe(false);
});

test("one topic numbers its own steps; the button says when a new unit follows", () => {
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
  expect(nextLabel(one, 0)).toBe("下一步");
  expect(nextLabel(one, 4)).toBe("完成");
  const whole = buildPlan([...tourTopics, closingTopic], {
    allows: access([]),
    viewport: "desktop",
    facts,
  });
  const lastOfApps = whole.findIndex((step, index) => whole[index + 1]?.topic === "security");
  expect(nextLabel(whole, lastOfApps)).toBe("下一單元");
  expect(whole.at(-1)?.anchors).toEqual(["tour-entry"]);
});

test("a stopped full tour resumes where it was, on either screen size", () => {
  const desktop = buildPlan([...tourTopics, closingTopic], {
    allows: access(["services"]),
    viewport: "desktop",
    facts,
  });
  const mobile = buildPlan([...tourTopics, closingTopic], {
    allows: access(["services"]),
    viewport: "mobile",
    facts,
  });
  const at = desktop.findIndex((step) => step.anchors[0] === "route-host");
  const memory = afterRun(emptyMemory(3), {
    plan: desktop,
    reached: at,
    completed: false,
    whole: true,
  });
  expect(memory.resume).toEqual({ topic: "routes", position: 3 });
  // Topics before the stop count as seen; the one in progress does not.
  expect(memory.seen).toEqual(["apps", "services"]);
  expect(resumeIndex(desktop, memory.resume)).toBe(at);
  // Phones reach the same step later in the topic (tab, sheet, …): same topic and place.
  expect(mobile[resumeIndex(mobile, memory.resume)]).toMatchObject({
    topic: "routes",
    position: 3,
  });
  // A step a topic no longer has falls back to the topic's start, an unknown topic to 0.
  expect(desktop[resumeIndex(desktop, { topic: "routes", position: 99 })]?.position).toBe(1);
  expect(resumeIndex(desktop, { topic: "gone", position: 1 })).toBe(0);
  // Finishing clears it; a single topic leaves an earlier full-tour stop alone.
  expect(
    afterRun(memory, { plan: desktop, reached: desktop.length - 1, completed: true, whole: true })
      .resume,
  ).toBeNull();
  const single = buildPlan(tourTopics, {
    allows: access([]),
    viewport: "desktop",
    facts,
    only: ["security"],
  });
  const after = afterRun(memory, {
    plan: single,
    reached: single.length - 1,
    completed: true,
    whole: false,
  });
  expect(after.resume).toEqual(memory.resume);
  expect(after.seen).toContain("security");
  // Stopping on the very first step leaves nothing to resume.
  expect(
    afterRun(emptyMemory(3), { plan: desktop, reached: 0, completed: false, whole: true }).resume,
  ).toBeNull();
});

test("stored tour memory is checked and belongs to one tour revision", () => {
  expect(parseMemory(null, 3)).toEqual(emptyMemory(3));
  expect(parseMemory({ version: 2, seen: ["apps"], resume: null }, 3)).toEqual(emptyMemory(3));
  expect(
    parseMemory(
      { version: 3, seen: ["apps", 4, "apps"], resume: { topic: "nas", position: 0 } },
      3,
    ),
  ).toEqual({ version: 3, seen: ["apps"], resume: null });
  expect(
    parseMemory({ version: 3, seen: [], resume: { topic: "nas", position: 2 } }, 3).resume,
  ).toEqual({ topic: "nas", position: 2 });
  expect(passedTopics([], 0, true)).toEqual([]);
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

test("a step's title never just repeats its unit's name", () => {
  for (const viewport of ["desktop", "mobile"] as const)
    for (const step of buildPlan(tourTopics, {
      allows: () => true,
      viewport,
      facts: { ...facts, admin: true },
    }))
      expect(step.title).not.toBe(step.topicLabel);
  // Inside the services sheet the whole sheet is lit, the entry ringed.
  const sheet = buildPlan(tourTopics, { allows: () => true, viewport: "mobile", facts }).filter(
    (step) => step.anchors[0]?.startsWith("sheet-"),
  );
  expect(sheet.length).toBeGreaterThan(0);
  expect(sheet.every((step) => step.frame === "sheet")).toBe(true);
});
