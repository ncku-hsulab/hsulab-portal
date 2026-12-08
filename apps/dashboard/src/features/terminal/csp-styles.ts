/**
 * The terminal document's CSP allows only same-origin stylesheets (`style-src 'self'`, no
 * 'unsafe-inline': PROTOCOL.md 12.8). Some of what it runs writes CSS into `<style>` elements
 * at run time: xterm.js (its theme, cell sizes and scrollbar), Sonner, Radix's scroll lock.
 * The browser refuses those (even an empty one, on insertion), leaving the terminal without
 * its colours.
 *
 * This document only: `document.createElement("style")` returns a hidden stand-in element
 * (`<csp-style hidden>`) that takes the CSS through `textContent`, `innerHTML` or appended text
 * nodes and keeps it in a constructed stylesheet (`document.adoptedStyleSheets`), which the
 * style-src directive does not govern. A sheet applies while its stand-in is in the document,
 * as the `<style>` would have. Nothing inline ever reaches the DOM, and injected `<style>` markup
 * (innerHTML of other elements) is still refused. Call before anything renders.
 */

type Adopted = { element: HTMLElement; sheet: CSSStyleSheet; text: string };

export const STYLE_STAND_IN = "csp-style";

export function installConstructedStyles(doc: Document = document): void {
  if (!("adoptedStyleSheets" in doc) || typeof CSSStyleSheet === "undefined") return;
  const adopted = new Set<Adopted>();
  const base = [...doc.adoptedStyleSheets];

  const sync = () => {
    const live: CSSStyleSheet[] = [];
    for (const entry of adopted) if (entry.element.isConnected) live.push(entry.sheet);
    const current = doc.adoptedStyleSheets;
    if (
      current.length === base.length + live.length &&
      live.every((sheet, i) => current[base.length + i] === sheet)
    )
      return;
    doc.adoptedStyleSheets = [...base, ...live];
  };
  let queued = false;
  const queueSync = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      sync();
    });
  };

  const create = Document.prototype.createElement;
  const standIn = (owner: Document): HTMLElement => {
    const element = create.call(owner, STYLE_STAND_IN) as HTMLElement;
    element.hidden = true;
    const entry: Adopted = { element, sheet: new CSSStyleSheet(), text: "" };
    adopted.add(entry);
    const update = (text: string) => {
      entry.text = text;
      entry.sheet.replaceSync(text);
      queueSync();
    };
    const text = {
      configurable: true,
      get: () => entry.text,
      set: (value: unknown) => update(String(value ?? "")),
    };
    Object.defineProperties(element, {
      textContent: text,
      innerHTML: text,
      innerText: text,
      // Sonner and react-style-singleton append a text node.
      appendChild: {
        configurable: true,
        value: <T extends Node>(node: T): T => {
          if (node.nodeType === Node.TEXT_NODE) update(entry.text + (node.textContent ?? ""));
          return node;
        },
      },
      // `<style>` properties callers set; kept, with no effect.
      type: { configurable: true, writable: true, value: "text/css" },
      media: { configurable: true, writable: true, value: "" },
    });
    return element;
  };

  doc.createElement = function createElement(
    this: Document,
    tag: string,
    options?: ElementCreationOptions,
  ) {
    if (tag.toLowerCase() === "style") return standIn(this);
    return create.call(this, tag, options);
  } as Document["createElement"];

  // Elements come and go (a dialog's scroll lock, a terminal disposed): the sheets follow.
  new MutationObserver(queueSync).observe(doc.documentElement, { childList: true, subtree: true });
}
