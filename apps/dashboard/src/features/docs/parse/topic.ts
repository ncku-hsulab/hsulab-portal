import { AUDIENCES, type Audience, type DocTopic } from "../model";
import { DocFormatError, splitFrontMatter, type FrontMatter } from "./front-matter";
import { parseBody } from "./markdown";

const KNOWN = new Set([
  "id",
  "title",
  "category",
  "summary",
  "audience",
  "routes",
  "tours",
  "related",
  "keywords",
  "preview",
]);

/** One topic file → a topic. Throws DocFormatError naming the file and what is wrong. */
export function parseTopic(file: string, source: string): DocTopic {
  try {
    const { fields, body } = splitFrontMatter(source);
    for (const key of Object.keys(fields))
      if (!KNOWN.has(key)) throw new DocFormatError(`不認得的欄位：${key}`);
    const id = text(fields, "id");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
      throw new DocFormatError(`id 只能有小寫英文、數字與 -：${id}`);
    const expected = file.split("/").at(-1)?.replace(/\.md$/, "");
    if (expected !== id) throw new DocFormatError(`檔名要和 id 一樣（${id}.md）`);
    const audience = list(fields, "audience");
    const unknown = audience.filter((value) => !AUDIENCES.includes(value as Audience));
    if (audience.length === 0 || unknown.length)
      throw new DocFormatError(`audience 只能是 ${AUDIENCES.join("、")}`);
    const preview = fields.preview ?? "false";
    if (preview !== "true" && preview !== "false")
      throw new DocFormatError("preview 只能是 true 或 false");
    return {
      id,
      title: text(fields, "title"),
      category: text(fields, "category"),
      summary: text(fields, "summary"),
      audience: audience as Audience[],
      routes: list(fields, "routes"),
      tours: list(fields, "tours"),
      related: list(fields, "related"),
      keywords: list(fields, "keywords"),
      preview: preview === "true",
      ...parseBody(body),
    };
  } catch (error) {
    if (error instanceof DocFormatError) throw new DocFormatError(`${file}：${error.message}`);
    throw error;
  }
}

function text(fields: FrontMatter, key: string): string {
  const value = fields[key];
  if (typeof value !== "string" || !value) throw new DocFormatError(`缺少 ${key}`);
  return value;
}

function list(fields: FrontMatter, key: string): string[] {
  const value = fields[key] ?? [];
  if (typeof value === "string") throw new DocFormatError(`${key} 要寫成清單：[a, b]`);
  return value;
}
