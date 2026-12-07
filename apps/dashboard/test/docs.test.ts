import { expect, test } from "bun:test";
import { checkDocs, docLinkUses, loadDocsSite } from "../docs-check";
import { docPath, isExternalHref, legacyDocsUrl } from "../src/features/docs/links";
import { tourHref, TOUR_IDS } from "../src/features/docs/tours";
import { tours } from "../src/features/tours/catalog";
import { docLinkProblems, findDocLinks, topicOf } from "../src/features/docs/validate";

const DOCS = "https://docs.hsulab.net";

test("every <DocLink> names a topic and section that exist on the docs site", () => {
  expect(docLinkUses().length).toBeGreaterThan(30);
  expect(checkDocs()).toEqual([]);
});

test("a missing topic or section is a problem", () => {
  const site = { topics: { tokens: ["compare"] }, tours: {} };
  const uses = findDocLinks(
    "page.tsx",
    `<DocLink topic="tokens" section="compare"> <DocLink topic="tokens" section="x"> <DocLink topic="nope" variant="row">`,
  );
  expect(docLinkProblems(site, uses)).toEqual([
    "page.tsx：<DocLink>：「tokens」沒有段落「x」",
    "page.tsx：<DocLink>：文件站沒有「nope」",
  ]);
});

test("topic files give their id and anchors", () => {
  expect(
    topicOf(
      "---\nid: tokens\ntitle: 權杖\n---\n\n## 快速理解\n\n### 怎麼選 {#compare}\n### B {#api}\n",
    ),
  ).toEqual({ id: "tokens", anchors: ["api", "compare"] });
  expect(topicOf("no front matter")).toBeNull();
});

test("links go to the docs site's stable /t/<id> address", () => {
  expect(docPath({ topic: "tokens", section: "compare" })).toBe(`${DOCS}/t/tokens#compare`);
  expect(docPath({ topic: "nas-mount" })).toBe(`${DOCS}/t/nas-mount`);
  expect(docPath({ topic: "file-placement" })).not.toContain("docs.apps.");
  expect(isExternalHref(docPath({ topic: "cli" }))).toBe(true);
  expect(isExternalHref("/docs")).toBe(false);
});

test("old 說明 addresses redirect to the docs site, sections kept", () => {
  expect(legacyDocsUrl("/docs")).toBe(`${DOCS}/`);
  expect(legacyDocsUrl("/docs/")).toBe(`${DOCS}/`);
  expect(legacyDocsUrl("/docs/tokens", "#compare")).toBe(`${DOCS}/t/tokens#compare`);
  expect(legacyDocsUrl("/docs/gateway")).toBe(`${DOCS}/t/gateway-identity`);
  expect(legacyDocsUrl("/docs/cli/extra")).toBe(`${DOCS}/t/cli`);
  expect(legacyDocsUrl("/docs/%3Cx%3E")).toBe(`${DOCS}/`);
  expect(legacyDocsUrl("/documents")).toBeNull();
  expect(legacyDocsUrl("/security")).toBeNull();
  // Every topic the old in-app 說明 had is on the docs site.
  const site = loadDocsSite();
  for (const id of [
    "access-protection",
    "account-signin",
    "app-kinds",
    "cli",
    "connect-machines",
    "connect-paths",
    "connect-signing",
    "gateway-identity",
    "nas-mount",
    "notifications",
    "sign-in-protection",
    "sso-apps",
    "tokens",
    "file-placement",
  ])
    expect(site.topics[id]).toBeDefined();
});

test("「帶我做一次」 on the docs site starts Portal's own tours on their first page", () => {
  const site = loadDocsSite();
  expect(Object.keys(site.tours).sort()).toEqual([...TOUR_IDS].sort());
  for (const tour of tours) expect(site.tours[tour.id]).toBe(tour.start);
  expect(tourHref("app.add")).toBe("/services/apps?tour=app.add");
});
