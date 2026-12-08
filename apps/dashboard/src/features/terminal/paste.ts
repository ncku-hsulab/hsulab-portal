/**
 * The paste guard (PROTOCOL.md 12.8): pasted text never carries control sequences into the
 * remote shell, and text with a line break asks first, since a shell may run each line.
 * xterm's own `paste()` then converts line breaks and wraps the text in bracketed paste when the
 * remote asked for it (DECSET 2004).
 */

/**
 * Removes C0 controls except Tab and line breaks, DEL and C1 controls. ESC is among them, so a
 * pasted `ESC [201~` cannot end bracketed paste early and run the rest as typed input.
 */
export function sanitizePaste(text: string): string {
  return (
    text
      .replace(/\r\n?/g, "\n")
      // oxlint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "")
  );
}

/** Whether a paste needs a confirmation: any line break, a trailing one included. */
export const pasteNeedsConfirm = (text: string) => /[\r\n]/.test(text);

/** Lines as the confirmation counts them: a final line break does not start another line. */
export function pasteLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * What to do with a paste: nothing (empty after cleaning), send it, or ask first. The text in
 * the result is the cleaned one.
 */
export function guardPaste(
  raw: string,
):
  | { kind: "empty" }
  | { kind: "send"; text: string }
  | { kind: "confirm"; text: string; lines: number } {
  const text = sanitizePaste(raw);
  if (!text) return { kind: "empty" };
  if (!pasteNeedsConfirm(text)) return { kind: "send", text };
  return { kind: "confirm", text, lines: pasteLines(text).length };
}
