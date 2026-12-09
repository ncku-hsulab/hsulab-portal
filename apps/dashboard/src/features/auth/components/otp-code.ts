/**
 * Turns whatever reached the code field into at most `length` ASCII digits: typed input,
 * a pasted "1234 5678" or "1234-5678", a whole sentence from an email, or full-width digits
 * from a Chinese input method (NFKC maps "１２３" to "123").
 */
export function normaliseOtp(
  raw: string,
  length: number,
  kind: "numeric" | "alphanumeric" = "numeric",
): string {
  const text = raw.normalize("NFKC");
  return (
    kind === "numeric" ? text.replace(/\D/g, "") : text.toUpperCase().replace(/[^A-Z0-9]/g, "")
  ).slice(0, length);
}

/** The slot sizes as groups: an even code splits in two halves (4 + 4, 3 + 3). */
export function otpGroups(length: number): number[] {
  return length % 2 === 0 && length >= 4 ? [length / 2, length / 2] : [length];
}

/**
 * A code as people compare it with the terminal: the two halves joined by a dash (`ABCDE-FGHJK`
 * for the 10-character Connect and CLI codes, the same split as Connect's displayCode and the
 * code field's slots). Accepts it typed or pasted with or without the dash, in any case.
 */
export function displayCode(raw: string): string {
  const plain = raw.replace(/[-\s]/g, "").toUpperCase();
  const groups = otpGroups(plain.length);
  return groups.length === 2 ? `${plain.slice(0, groups[0])}-${plain.slice(groups[0])}` : plain;
}
