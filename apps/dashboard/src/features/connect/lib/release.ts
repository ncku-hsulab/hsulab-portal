/**
 * Resolves once the press that finished a hold-to-confirm ends (key or pointer up), or after a
 * short wait. The next step opens only then, so the released Space or Enter cannot land on a
 * button of the sheet or dialog that just opened.
 */
export function afterRelease(timeoutMs = 800): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      window.removeEventListener("keyup", done, true);
      window.removeEventListener("pointerup", done, true);
      // Let the release finish before anything else takes focus.
      window.setTimeout(resolve, 0);
    };
    const timer = window.setTimeout(done, timeoutMs);
    window.addEventListener("keyup", done, true);
    window.addEventListener("pointerup", done, true);
  });
}
