import type {
  BlockContent,
  Code,
  DefinitionContent,
  List,
  PhrasingContent,
  Root,
  RootContent,
  Table,
} from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { DETAILS, QUICK, type Block, type DocSection, type Inline } from "../model";
import { DocFormatError } from "./front-matter";

/**
 * A topic's Markdown, parsed by remark (mdast, with GFM tables) and mapped to the docs' own
 * blocks. Only a subset is allowed, so a topic reads the same in the repository, in the app and
 * in search; anything else fails the checks with its line number:
 *
 * - `## 快速理解` then `## 技術細節`: the two layers, both required, in this order.
 * - `### 標題 {#id}`: a section of a layer; the id is its stable deep link.
 * - paragraphs, `-` and `1.` lists (one level), tables, `> notes` (`> [!WARN] …` for a warning),
 *   fenced code (```sh title="macOS"```; titled fences that follow each other show as tabs), and
 *   `::name` alone in a paragraph for an embedded diagram or reference block.
 * - inline: `code`, **strong**, [text](href). `doc:topic#section` links to another topic.
 */

export type ParsedBody = { quick: Block[]; details: Block[]; sections: DocSection[]; text: string };

const LAYERS = { 快速理解: QUICK, 技術細節: DETAILS } as const;
type LayerTitle = keyof typeof LAYERS;

const parser = unified().use(remarkParse).use(remarkGfm);

type Node = RootContent | BlockContent | DefinitionContent | PhrasingContent;

function fail(node: Node | undefined, message: string): never {
  const line = node?.position?.start.line;
  throw new DocFormatError(line ? `第 ${line} 行：${message}` : message);
}

export function parseBody(body: string): ParsedBody {
  const root = parser.parse(body.replace(/\r\n?/g, "\n")) as Root;
  const layers: Record<string, Block[]> = {};
  const sections: DocSection[] = [];
  const order: string[] = [];
  let blocks: Block[] | null = null;

  for (const node of root.children) {
    if (node.type === "heading" && node.depth === 2) {
      const title = plain(node.children).trim();
      if (!(title in LAYERS))
        fail(node, `只能有「## 快速理解」與「## 技術細節」，看到「${title}」`);
      const id = LAYERS[title as LayerTitle];
      if (layers[id]) fail(node, `「${title}」出現兩次`);
      layers[id] = blocks = [];
      order.push(id);
      continue;
    }
    if (!blocks) fail(node, "內容要放在「## 快速理解」或「## 技術細節」底下");
    blocks.push(toBlock(node, sections));
  }

  if (order[0] !== QUICK || order[1] !== DETAILS)
    throw new DocFormatError("需要「## 快速理解」與「## 技術細節」兩層，依這個順序");
  const quick = layers[QUICK] ?? [];
  const details = layers[DETAILS] ?? [];
  if (quick.length === 0 || details.length === 0) throw new DocFormatError("兩層都要有內容");
  return { quick, details, sections, text: [...quick, ...details].map(blockText).join("\n") };
}

function toBlock(node: RootContent, sections: DocSection[]): Block {
  switch (node.type) {
    case "heading": {
      const heading = /^(.+?)\s*\{#([a-z0-9-]+)\}$/.exec(plain(node.children).trim());
      if (node.depth !== 3 || !heading) fail(node, "標題請用「### 標題 {#id}」，並加上 id");
      const [, text = "", id = ""] = heading;
      if (sections.some((section) => section.id === id) || id === QUICK || id === DETAILS)
        fail(node, `段落 id「${id}」重複`);
      sections.push({ id, title: text });
      return { kind: "heading", id, text };
    }
    case "paragraph": {
      const embed = /^::([a-z0-9/-]+)$/.exec(plain(node.children).trim());
      if (embed && node.children.length === 1) return { kind: "embed", name: embed[1] ?? "" };
      return { kind: "paragraph", content: inline(node.children) };
    }
    case "list":
      return list(node);
    case "table":
      return table(node);
    case "blockquote": {
      const content = node.children.flatMap((child) =>
        child.type === "paragraph" ? inline(child.children) : fail(child, "註記裡只能有文字"),
      );
      const first = content[0];
      const warn = first?.kind === "text" && /^\[!WARN\]\s*/.exec(first.text);
      if (warn && first?.kind === "text") {
        const rest = first.text.slice(warn[0].length);
        return {
          kind: "callout",
          tone: "warn",
          content: rest ? [{ kind: "text", text: rest }, ...content.slice(1)] : content.slice(1),
        };
      }
      return { kind: "callout", tone: "note", content };
    }
    case "code":
      return code(node);
    default:
      return fail(node, `不支援的 Markdown（${node.type}）`);
  }
}

function list(node: List): Block {
  return {
    kind: "list",
    ordered: Boolean(node.ordered),
    items: node.children.map((item) =>
      item.children.flatMap((child, index) => {
        if (child.type !== "paragraph") return fail(child, "清單只能有一層文字");
        const content = inline(child.children);
        return index === 0 ? content : [{ kind: "text" as const, text: " " }, ...content];
      }),
    ),
  };
}

function table(node: Table): Block {
  const [head, ...rows] = node.children.map((row) =>
    row.children.map((cell) => inline(cell.children)),
  );
  if (!head) fail(node, "表格沒有標題列");
  return { kind: "table", head, rows };
}

function code(node: Code): Block {
  const title = /(?:^|\s)title="([^"]*)"/.exec(node.meta ?? "");
  return { kind: "code", language: node.lang || "text", title: title?.[1] ?? "", text: node.value };
}

/** Wrapped lines join with no space between two CJK characters, one space otherwise. */
function unwrap(text: string): string {
  const cjk = /[　-鿿＀-￯]/;
  return text.replace(/[ \t]*\n[ \t]*/g, (_, at: number, all: string) =>
    cjk.test(all[at - 1] ?? "") || cjk.test(all[at + _.length] ?? "") ? "" : " ",
  );
}

function inline(nodes: PhrasingContent[]): Inline[] {
  const out: Inline[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case "text": {
        const text = unwrap(node.value);
        const last = out.at(-1);
        if (last?.kind === "text") last.text += text;
        else out.push({ kind: "text", text });
        break;
      }
      case "strong":
        out.push({ kind: "strong", children: inline(node.children) });
        break;
      case "inlineCode":
        out.push({ kind: "code", text: node.value });
        break;
      case "link":
        out.push({ kind: "link", href: node.url, children: inline(node.children) });
        break;
      case "break":
        out.push({ kind: "text", text: " " });
        break;
      default:
        fail(node, `不支援的行內格式（${node.type}）`);
    }
  }
  return out;
}

/** The text of phrasing nodes, for headings and `::name`. */
function plain(nodes: PhrasingContent[]): string {
  return nodes
    .map((node) => ("value" in node ? node.value : "children" in node ? plain(node.children) : ""))
    .join("");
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
