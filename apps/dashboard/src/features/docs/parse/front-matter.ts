/**
 * The front matter between the two `---` lines of a topic file: `key: value` and
 * `key: [a, b]`, nothing more; an indented line continues the one above (the formatter wraps long
 * lists that way). A small reader instead of a YAML library: topics are ours, and an unknown
 * shape should fail loudly rather than mean something surprising.
 */

export type FrontMatter = Record<string, string | string[]>;

export class DocFormatError extends Error {}

export function splitFrontMatter(source: string): { fields: FrontMatter; body: string } {
  const text = source.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!text.startsWith("---\n")) throw new DocFormatError("檔案開頭沒有 front matter（---）");
  const end = text.indexOf("\n---", 4);
  if (end < 0) throw new DocFormatError("front matter 沒有結束的 ---");
  const lines: { line: string; number: number }[] = [];
  for (const [index, raw] of text.slice(4, end).split("\n").entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const previous = lines.at(-1);
    if (/^\s/.test(raw) && previous) previous.line += ` ${line}`;
    else lines.push({ line, number: index + 1 });
  }
  const fields: FrontMatter = {};
  for (const { line, number } of lines) {
    const match = /^([a-z][a-z-]*):\s*(.*)$/.exec(line);
    if (!match) throw new DocFormatError(`front matter 第 ${number} 行看不懂：${line}`);
    const [, key = "", value = ""] = match;
    if (key in fields) throw new DocFormatError(`front matter 重複的欄位：${key}`);
    fields[key] = value.startsWith("[") ? readList(value, key) : unquote(value);
  }
  return { fields, body: text.slice(end + 4).replace(/^[^\n]*\n/, "") };
}

function readList(value: string, key: string): string[] {
  if (!value.endsWith("]")) throw new DocFormatError(`${key} 的清單沒有結束的 ]`);
  return value
    .slice(1, -1)
    .split(",")
    .map((item) => unquote(item.trim()))
    .filter(Boolean);
}

const unquote = (value: string) => value.replace(/^(["'])(.*)\1$/, "$2");
