/**
 * DEV ONLY. Splits terminal input into keys: plain characters, control bytes and escape
 * sequences (CSI, SS3, Alt+key), and bracketed paste as one token.
 */

export type InputToken =
  | { kind: "text"; value: string }
  | { kind: "control"; value: string }
  | { kind: "sequence"; value: string }
  | { kind: "paste"; value: string };

const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

export function tokenize(input: string): InputToken[] {
  const tokens: InputToken[] = [];
  let index = 0;
  while (index < input.length) {
    if (input.startsWith(PASTE_START, index)) {
      const end = input.indexOf(PASTE_END, index + PASTE_START.length);
      const stop = end === -1 ? input.length : end;
      tokens.push({ kind: "paste", value: input.slice(index + PASTE_START.length, stop) });
      index = end === -1 ? input.length : end + PASTE_END.length;
      continue;
    }
    const character = input[index]!;
    if (character === "\x1b") {
      // oxlint-disable-next-line no-control-regex
      const match = /^\x1b(\[[0-9;?]*[~A-Za-z]|O[A-Za-z]|[\s\S])?/.exec(input.slice(index))!;
      tokens.push({ kind: "sequence", value: match[0] });
      index += match[0].length;
      continue;
    }
    const code = character.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) {
      tokens.push({ kind: "control", value: character });
      index += 1;
      continue;
    }
    const point = input.codePointAt(index)!;
    const text = String.fromCodePoint(point);
    tokens.push({ kind: "text", value: text });
    index += text.length;
  }
  return tokens;
}

/** A readable name for a key, for the `keys` command: `ESC [ 1 ; 5 A`, `^C`, `a`. */
export function describe(token: InputToken): string {
  if (token.kind === "text") return token.value === " " ? "空白" : token.value;
  if (token.kind === "paste") return `貼上 ${JSON.stringify(token.value)}`;
  return [...token.value]
    .map((character) => {
      const code = character.charCodeAt(0);
      if (character === "\x1b") return "ESC";
      if (code === 0x7f) return "DEL";
      if (code < 0x20) return `^${String.fromCharCode(code + 0x40)}`;
      return character;
    })
    .join(" ");
}
