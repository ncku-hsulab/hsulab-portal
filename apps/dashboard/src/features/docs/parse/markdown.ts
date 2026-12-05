import { DETAILS, QUICK, type Block, type DocSection, type Inline } from "../model";
import { DocFormatError } from "./front-matter";

/**
 * The Markdown a topic is written in, as blocks. Deliberately a small subset, so a topic reads
 * the same in the repository, in the app and in search:
 *
 * - `## 快速理解` then `## 技術細節`: the two layers, both required, in this order.
 * - `### 標題 {#id}`: a section of a layer; the id is its stable deep link.
 * - paragraphs, `-` and `1.` lists (indented lines continue an item), `| tables |`,
 *   `> notes` (`> [!WARN] …` for a warning), fenced code (```sh title="macOS"``` — fences that
 *   follow each other with titles show as tabs), and `::name` on its own line for an embedded
 *   diagram or reference block.
 * - inline: `code`, **strong**, [text](href). `doc:topic#section` links to another topic.
 */

export type ParsedBody = { quick: Block[]; details: Block[]; sections: DocSection[]; text: string };

const LAYERS = { 快速理解: QUICK, 技術細節: DETAILS } as const;
type LayerTitle = keyof typeof LAYERS;

export function parseBody(body: string): ParsedBody {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const layers: Record<string, Block[]> = {};
  const sections: DocSection[] = [];
  const order: string[] = [];
  let blocks: Block[] | null = null;
  let index = 0;

  const fail = (message: string): never => {
    throw new DocFormatError(`第 ${index + 1} 行：${message}`);
  };
  const need = () => blocks ?? fail("內容要放在「## 快速理解」或「## 技術細節」底下");

  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (!line.trim()) {
      index++;
      continue;
    }
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      const title = (h2[1] ?? "").trim();
      if (!(title in LAYERS)) fail(`只能有「## 快速理解」與「## 技術細節」，看到「${title}」`);
      const id = LAYERS[title as LayerTitle];
      if (layers[id]) fail(`「${title}」出現兩次`);
      layers[id] = blocks = [];
      order.push(id);
      index++;
      continue;
    }
    const h3 = /^###\s+(.+?)\s*\{#([a-z0-9-]+)\}\s*$/.exec(line);
    if (h3) {
      const [, text = "", id = ""] = h3;
      if (sections.some((section) => section.id === id) || id === QUICK || id === DETAILS)
        fail(`段落 id「${id}」重複`);
      sections.push({ id, title: text });
      need().push({ kind: "heading", id, text });
      index++;
      continue;
    }
    if (/^#{1,6}\s/.test(line)) fail("標題請用「### 標題 {#id}」，並加上 id");
    const embed = /^::([a-z0-9/-]+)\s*$/.exec(line);
    if (embed) {
      need().push({ kind: "embed", name: embed[1] ?? "" });
      index++;
      continue;
    }
    const fence = /^```([\w-]*)(?:\s+title="([^"]*)")?\s*$/.exec(line);
    if (fence) {
      const end = lines.findIndex((next, at) => at > index && next.trimEnd() === "```");
      if (end < 0) fail("程式碼區塊沒有結束的 ```");
      need().push({
        kind: "code",
        language: fence[1] || "text",
        title: fence[2] ?? "",
        text: lines.slice(index + 1, end).join("\n"),
      });
      index = end + 1;
      continue;
    }
    if (line.startsWith("|")) {
      const rows: string[] = [];
      while (lines[index]?.startsWith("|")) rows.push(lines[index++] ?? "");
      need().push(parseTable(rows, fail));
      continue;
    }
    if (line.startsWith(">")) {
      const quoted: string[] = [];
      while (lines[index]?.startsWith(">"))
        quoted.push((lines[index++] ?? "").replace(/^>\s?/, ""));
      const joined = joinLines(quoted);
      const warn = /^\[!WARN\]\s*/.exec(joined);
      need().push({
        kind: "callout",
        tone: warn ? "warn" : "note",
        content: parseInline(warn ? joined.slice(warn[0].length) : joined),
      });
      continue;
    }
    const bullet = /^(-|\d+\.)\s+/.exec(line);
    if (bullet) {
      const ordered = bullet[1] !== "-";
      const items: string[][] = [];
      while (index < lines.length) {
        const next = lines[index] ?? "";
        const item = /^(-|\d+\.)\s+(.*)$/.exec(next);
        if (item && (item[1] !== "-") === ordered) items.push([item[2] ?? ""]);
        else if (/^\s{2,}\S/.test(next) && items.length) items.at(-1)?.push(next.trim());
        else break;
        index++;
      }
      need().push({
        kind: "list",
        ordered,
        items: items.map((item) => parseInline(joinLines(item))),
      });
      continue;
    }
    const paragraph: string[] = [];
    while (index < lines.length && isParagraphLine(lines[index] ?? ""))
      paragraph.push(lines[index++] ?? "");
    need().push({ kind: "paragraph", content: parseInline(joinLines(paragraph)) });
  }

  if (order[0] !== QUICK || order[1] !== DETAILS)
    throw new DocFormatError("需要「## 快速理解」與「## 技術細節」兩層，依這個順序");
  const quick = layers[QUICK] ?? [];
  const details = layers[DETAILS] ?? [];
  if (quick.length === 0 || details.length === 0) throw new DocFormatError("兩層都要有內容");
  return { quick, details, sections, text: [...quick, ...details].map(blockText).join("\n") };
}

function isParagraphLine(line: string) {
  return line.trim() !== "" && !/^(#{1,6}\s|```|\||>|-\s|\d+\.\s|::[a-z])/.test(line);
}

/** Joins wrapped lines: no space between two CJK characters, one space otherwise. */
function joinLines(lines: string[]): string {
  return lines
    .map((line) => line.trim())
    .reduce((text, line) => {
      if (!text) return line;
      const cjk = /[　-鿿＀-￯]/;
      return text + (cjk.test(text.at(-1) ?? "") || cjk.test(line[0] ?? "") ? "" : " ") + line;
    }, "");
}

function parseTable(rows: string[], fail: (message: string) => never): Block {
  const cells = (row: string) =>
    row
      .trim()
      .replace(/^\||\|$/g, "")
      .split(/(?<!\\)\|/)
      .map((cell) => parseInline(cell.trim().replace(/\\\|/g, "|")));
  const [head, divider, ...body] = rows;
  if (!head || !divider || !/^\|[\s:|-]+\|$/.test(divider.trim())) fail("表格的第二行要是 |---|");
  const columns = cells(head ?? "");
  const parsed = body.map(cells);
  if (parsed.some((row) => row.length !== columns.length)) fail("表格每一列的欄數要一樣");
  return { kind: "table", head: columns, rows: parsed };
}

/** `code`, **strong** and [text](href); a backslash keeps the next character as text. */
export function parseInline(source: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ kind: "text", text });
    text = "";
  };
  for (let at = 0; at < source.length;) {
    const char = source[at] ?? "";
    if (char === "\\" && at + 1 < source.length) {
      text += source[at + 1];
      at += 2;
      continue;
    }
    if (char === "`") {
      const end = source.indexOf("`", at + 1);
      if (end > at) {
        flush();
        out.push({ kind: "code", text: source.slice(at + 1, end) });
        at = end + 1;
        continue;
      }
    }
    if (source.startsWith("**", at)) {
      const end = source.indexOf("**", at + 2);
      if (end > at + 2) {
        flush();
        out.push({ kind: "strong", children: parseInline(source.slice(at + 2, end)) });
        at = end + 2;
        continue;
      }
    }
    if (char === "[") {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(source.slice(at));
      if (link) {
        flush();
        out.push({ kind: "link", href: link[2] ?? "", children: parseInline(link[1] ?? "") });
        at += link[0].length;
        continue;
      }
    }
    text += char;
    at++;
  }
  flush();
  return out;
}

export function inlineText(content: Inline[]): string {
  return content
    .map((part) => ("children" in part ? inlineText(part.children) : part.text))
    .join("");
}

export function blockText(block: Block): string {
  switch (block.kind) {
    case "heading":
      return block.text;
    case "paragraph":
    case "callout":
      return inlineText(block.content);
    case "list":
      return block.items.map(inlineText).join("\n");
    case "code":
      return `${block.title}\n${block.text}`;
    case "table":
      return [block.head, ...block.rows].map((row) => row.map(inlineText).join(" ")).join("\n");
    case "embed":
      return "";
  }
}

/** Every link href in a list of blocks (for the link check). */
export function blockLinks(blocks: Block[]): string[] {
  const walk = (content: Inline[]): string[] =>
    content.flatMap((part) =>
      part.kind === "link"
        ? [part.href, ...walk(part.children)]
        : part.kind === "strong"
          ? walk(part.children)
          : [],
    );
  return blocks.flatMap((block) => {
    switch (block.kind) {
      case "paragraph":
      case "callout":
        return walk(block.content);
      case "list":
        return block.items.flatMap(walk);
      case "table":
        return [block.head, ...block.rows].flatMap((row) => row.flatMap(walk));
      default:
        return [];
    }
  });
}
