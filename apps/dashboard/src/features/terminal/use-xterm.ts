import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { useEffect, useRef, useState, type RefObject } from "react";
import { darkTheme, FONT_FAMILY, lightTheme, searchDecorations } from "./theme";

/**
 * One xterm.js terminal in `container`: fitted to it, themed by the system appearance, with
 * copy, paste and search shortcuts. Everything typed goes to `onInput`; nothing is kept or
 * logged here. The terminal and its listeners are disposed with the component.
 */

export type XtermHandle = {
  terminal: Terminal;
  search: SearchAddon;
  fit: () => void;
};

export type XtermEvents = {
  /** Bytes the person typed (or xterm answered), to send to the remote side. */
  onInput: (data: string) => void;
  onResize: (cols: number, rows: number) => void;
  /** A paste from ⌘V, Ctrl+Shift+V or the context menu, before it reaches the terminal. */
  onPaste: (text: string) => void;
  /** ⌘F or Ctrl+Shift+F. */
  onFind: () => void;
};

const mac = () => /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
const dark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useXterm(
  container: RefObject<HTMLDivElement | null>,
  { fontSize, screenReader }: { fontSize: number; screenReader: boolean },
  events: XtermEvents,
): XtermHandle | null {
  const [handle, setHandle] = useState<XtermHandle | null>(null);
  // The live terminal, for option changes (state holds it for rendering only).
  const live = useRef<Terminal | null>(null);
  const latest = useRef(events);
  useEffect(() => {
    latest.current = events;
  });
  const initial = useRef({ fontSize, screenReader });

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const terminal = new Terminal({
      fontFamily: FONT_FAMILY,
      fontSize: initial.current.fontSize,
      lineHeight: 1.15,
      scrollback: 5000,
      cursorBlink: !reduced(),
      // unicode11 is a proposed API.
      allowProposedApi: true,
      macOptionIsMeta: false,
      // Option+click moves the cursor on macOS; Alt+drag selects a column elsewhere.
      altClickMovesCursor: true,
      rightClickSelectsWord: true,
      screenReaderMode: initial.current.screenReader,
      theme: dark() ? darkTheme : lightTheme,
    });
    const fitAddon = new FitAddon();
    const search = new SearchAddon();
    const unicode = new Unicode11Addon();
    terminal.loadAddon(fitAddon);
    terminal.loadAddon(search);
    terminal.loadAddon(unicode);
    terminal.unicode.activeVersion = "11";
    // Links open in a new tab, without this page as their opener; only web addresses.
    terminal.loadAddon(
      new WebLinksAddon((event, uri) => {
        if (!/^https?:\/\//i.test(uri)) return;
        event.preventDefault();
        window.open(uri, "_blank", "noopener,noreferrer");
      }),
    );

    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
      const key = event.key.toLowerCase();
      const command = mac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && event.shiftKey;
      if (command && key === "f") {
        event.preventDefault();
        latest.current.onFind();
        return false;
      }
      // Ctrl+Shift+C copies a selection (Ctrl+C stays the remote's interrupt).
      if (!mac() && event.ctrlKey && event.shiftKey && key === "c") {
        event.preventDefault();
        const selection = terminal.getSelection();
        if (selection) void navigator.clipboard?.writeText(selection);
        return false;
      }
      // Ctrl+Shift+V: the browser's paste event follows, which the capture listener guards.
      if (!mac() && event.ctrlKey && event.shiftKey && key === "v") return false;
      return true;
    });

    terminal.open(element);
    const fit = () => {
      if (!element.isConnected || element.clientWidth === 0 || element.clientHeight === 0) return;
      fitAddon.fit();
    };
    fit();

    const subscriptions = [
      terminal.onData((data) => latest.current.onInput(data)),
      terminal.onResize(({ cols, rows }) => latest.current.onResize(cols, rows)),
    ];

    // Paste is guarded before xterm sees it (capture phase on the terminal's own element).
    const paste = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      latest.current.onPaste(event.clipboardData?.getData("text/plain") ?? "");
    };
    element.addEventListener("paste", paste, true);

    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(element);

    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const retheme = () => {
      terminal.options.theme = scheme.matches ? darkTheme : lightTheme;
      search.clearDecorations();
    };
    scheme.addEventListener("change", retheme);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reblink = () => (terminal.options.cursorBlink = !motion.matches);
    motion.addEventListener("change", reblink);

    live.current = terminal;
    setHandle({ terminal, search, fit });
    return () => {
      live.current = null;
      setHandle(null);
      cancelAnimationFrame(frame);
      observer.disconnect();
      scheme.removeEventListener("change", retheme);
      motion.removeEventListener("change", reblink);
      element.removeEventListener("paste", paste, true);
      for (const subscription of subscriptions) subscription.dispose();
      terminal.dispose();
    };
  }, [container]);

  useEffect(() => {
    const terminal = live.current;
    if (!handle || !terminal || terminal.options.fontSize === fontSize) return;
    terminal.options.fontSize = fontSize;
    handle.fit();
  }, [handle, fontSize]);

  useEffect(() => {
    if (handle && live.current) live.current.options.screenReaderMode = screenReader;
  }, [handle, screenReader]);

  return handle;
}

export const searchOptions = () => ({
  caseSensitive: false,
  decorations: searchDecorations(dark()),
});
