import { expect, test } from "bun:test";
import { checkDocs, docLinkUses, loadDocs } from "../docs-check";
import { categories } from "../src/features/docs/content/categories";
import { EMBED_NAMES } from "../src/features/docs/embed-names";
import { docPath, readDocPath } from "../src/features/docs/links";
import { parseBody } from "../src/features/docs/parse/markdown";
import { parseTopic } from "../src/features/docs/parse/topic";
import { createDocsIndex } from "../src/features/docs/search";
import { createDocsSource } from "../src/features/docs/source";
import { TOUR_IDS, tourHref } from "../src/features/docs/tours";
import { docsProblems } from "../src/features/docs/validate";

const topic = (
  front: string,
  body = "## 快速理解\n\n一句。\n\n## 技術細節\n\n### 細節 {#more}\n\n兩句。",
) =>
  `---\nid: sample\ntitle: 範例\ncategory: apps\nsummary: 一行\naudience: [member]\n${front}---\n\n${body}\n`;

test("every topic parses and every link, embed, tour and <DocLink> resolves", () => {
  expect(checkDocs()).toEqual([]);
});

test("every category has topics and every topic has both layers", () => {
  const docs = loadDocs();
  expect(docs.topics().length).toBeGreaterThanOrEqual(10);
  for (const topic of docs.topics()) {
    expect(topic.quick.length).toBeGreaterThan(0);
    expect(topic.details.length).toBeGreaterThan(0);
  }
});

test("feature pages link into 說明", () => {
  expect(docLinkUses().length).toBeGreaterThan(0);
});

test("unknown categories, broken links, missing tours and embeds are problems", () => {
  const source = createDocsSource(
    {
      "./content/sample.md": topic(
        "tours: [nope]\nrelated: [ghost]\n",
        "## 快速理解\n\n見 [這裡](doc:ghost#x)。\n\n::no-such\n\n## 技術細節\n\n細節。",
      ),
    },
    [{ id: "other", title: "其他", summary: "" }],
  );
  const problems = docsProblems(source, {
    embeds: EMBED_NAMES,
    tours: ["app.add"],
    uses: [{ file: "page.tsx", topic: "sample", section: "missing" }],
  });
  expect(problems.join("\n")).toContain("不認得的分類「apps」");
  expect(problems.join("\n")).toContain("沒有導覽「nope」");
  expect(problems.join("\n")).toContain("related 的「ghost」不存在");
  expect(problems.join("\n")).toContain("doc:ghost#x");
  expect(problems.join("\n")).toContain("::no-such");
  expect(problems.join("\n")).toContain("page.tsx：<DocLink>：「sample」沒有段落「missing」");
  expect(problems.join("\n")).toContain("分類「other」沒有任何說明");
});

test("front matter is strict", () => {
  expect(() => parseTopic("./content/sample.md", topic("color: red\n"))).toThrow("不認得的欄位");
  expect(() => parseTopic("./content/other.md", topic(""))).toThrow("檔名要和 id 一樣");
  expect(() =>
    parseTopic("./content/sample.md", topic("audience: [boss]\n".replace("", ""))),
  ).toThrow();
  expect(() =>
    parseTopic("./content/sample.md", topic("", "## 技術細節\n\nx\n\n## 快速理解\n\ny")),
  ).toThrow("依這個順序");
});

test("the Markdown subset", () => {
  const body = parseBody(
    [
      "## 快速理解",
      "",
      "第一行",
      "接著第二行 and `code` **粗體** [連結](doc:tokens#compare)。",
      "",
      "- 一",
      "  續行",
      "1. 甲",
      "",
      "> [!WARN] 小心",
      "",
      "| A | B |",
      "|---|---|",
      "| `x \\| y` | 說明 |",
      "",
      "## 技術細節",
      "",
      "### 段落 {#part}",
      "",
      '```sh title="macOS"',
      "echo hi",
      "```",
      "::token-kinds",
    ].join("\n"),
  );
  expect(body.quick.map((block) => block.kind)).toEqual([
    "paragraph",
    "list",
    "list",
    "callout",
    "table",
  ]);
  const [paragraph] = body.quick;
  expect(paragraph?.kind === "paragraph" && paragraph.content[0]).toEqual({
    kind: "text",
    text: "第一行接著第二行 and ",
  });
  expect(body.quick[1]).toEqual({
    kind: "list",
    ordered: false,
    items: [[{ kind: "text", text: "一續行" }]],
  });
  expect(body.quick[3]).toMatchObject({ kind: "callout", tone: "warn" });
  expect(body.quick[4]).toMatchObject({ head: [[{ text: "A" }], [{ text: "B" }]] });
  expect(body.sections).toEqual([{ id: "part", title: "段落" }]);
  expect(body.details.at(-2)).toEqual({
    kind: "code",
    language: "sh",
    title: "macOS",
    text: "echo hi",
  });
  expect(body.details.at(-1)).toEqual({ kind: "embed", name: "token-kinds" });
});

test("search finds topics and sections, best match first", () => {
  const index = createDocsIndex(loadDocs());
  expect(index.search("權杖")[0]?.topic).toBe("tokens");
  const quic = index.search("QUIC");
  expect(quic.some((hit) => hit.topic === "connect-paths" && hit.section === "why-quic")).toBe(
    true,
  );
  expect(index.search("hsl_ curl").length).toBeGreaterThan(0);
  expect(index.search("   ")).toEqual([]);
});

test("doc paths round-trip", () => {
  expect(docPath({ topic: "tokens", section: "compare" })).toBe("/docs/tokens#compare");
  expect(readDocPath("/docs/tokens", "#compare")).toEqual({ topic: "tokens", section: "compare" });
  expect(readDocPath("/docs")).toBeNull();
  expect(readDocPath("/security")).toBeNull();
});

test("categories are in the order they are listed", () => {
  const docs = loadDocs();
  const seen = [...new Set(docs.topics().map((topic) => topic.category))];
  expect(seen).toEqual(categories.map((category) => category.id));
});

test("「帶我做一次」 uses the agreed tour ids and starts them with ?tour= on their first page", () => {
  expect([...TOUR_IDS].sort()).toEqual(
    [
      "announce.post",
      "app.add",
      "app.add-connect",
      "connect.add-machine",
      "connect.share",
      "guest.invite",
    ].sort(),
  );
  expect(tourHref("app.add")).toBe("/services/apps?tour=app.add");
});
