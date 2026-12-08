/**
 * The terminal page fills the visible area, which on a phone ends at the software keyboard.
 * The root element follows `visualViewport` through CSS variables (`--vv-top`, `--vv-height`),
 * so the key bar sits on the keyboard and the terminal shrinks with it, with no scrolling of
 * the page behind. `data-keyboard` says the keyboard is up (the key bar then drops the
 * home-indicator inset, which the keyboard covers).
 */

/** Taller than any browser bar that comes and goes, shorter than any keyboard. */
const KEYBOARD_MIN_PX = 120;

export function followVisualViewport(root: HTMLElement): () => void {
  const viewport = window.visualViewport;
  let frame = 0;
  const apply = () => {
    frame = 0;
    const height = viewport?.height ?? window.innerHeight;
    const top = viewport?.offsetTop ?? 0;
    root.style.setProperty("--vv-height", `${Math.round(height)}px`);
    root.style.setProperty("--vv-top", `${Math.round(top)}px`);
    root.toggleAttribute("data-keyboard", window.innerHeight - height > KEYBOARD_MIN_PX);
    // iOS scrolls the layout viewport to reveal a focused field; the page itself never moves.
    if (window.scrollY !== 0 && !viewport) window.scrollTo(0, 0);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(apply);
  };
  apply();
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  window.addEventListener("resize", schedule);
  return () => {
    cancelAnimationFrame(frame);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
  };
}
