import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";

/**
 * Bump when the rules below change: stored HTML sanitized by an older version is rebuilt
 * from the original message the next time it is opened.
 */
export const MAIL_HTML_SANITIZER = 1;

const MAX_INPUT = 1_000_000;
const MAX_OUTPUT = 1_500_000;

const window = new JSDOM("").window;
const purifier = createDOMPurify(window as unknown as Parameters<typeof createDOMPurify>[0]);

/** Inline images only; anything fetched from elsewhere can track the reader. */
const safeImage = /^data:image\/(?:png|gif|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i;
const safeLink = /^(?:https?:|mailto:|tel:)/i;
/** Every way CSS can load or execute something: url(), @import, old IE/Firefox bindings. */
const cssLoads = /url\s*\(|@import|expression\s*\(|behavior\s*:|-moz-binding|image-set\s*\(/i;

function cleanCss(css: string, blocked: { remote: boolean }) {
  if (!cssLoads.test(css)) return css;
  blocked.remote = true;
  return css
    .replace(/@import[^;]*;?/gi, "")
    .replace(/(?:url|image-set|expression)\s*\((?:[^()]|\([^()]*\))*\)/gi, "none")
    .replace(/behavior\s*:[^;}]*;?/gi, "")
    .replace(/-moz-binding\s*:[^;}]*;?/gi, "");
}

/**
 * Message HTML reduced to presentation: no scripts, frames, forms, event handlers, remote
 * images or CSS loads, and links only to web, mail and phone addresses. The dashboard also
 * renders it in a script-less sandboxed frame with a `default-src 'none'` policy, so these
 * rules are one of two independent layers.
 */
export function sanitizeMailHtml(html: string) {
  const blocked = { remote: false };
  purifier.removeAllHooks();
  purifier.addHook("uponSanitizeElement", (node, data) => {
    if (data.tagName === "style" && node.textContent)
      node.textContent = cleanCss(node.textContent, blocked);
  });
  purifier.addHook("afterSanitizeAttributes", (node) => {
    const element = node as Element;
    for (const name of ["src", "background", "poster", "srcset"]) {
      const value = element.getAttribute(name);
      if (value === null) continue;
      if (name === "src" && safeImage.test(value.trim())) continue;
      element.removeAttribute(name);
      blocked.remote = true;
    }
    const style = element.getAttribute("style");
    if (style) element.setAttribute("style", cleanCss(style, blocked));
    if (element.tagName === "A") {
      const href = element.getAttribute("href")?.trim();
      if (href && safeLink.test(href)) {
        element.setAttribute("href", href);
        element.setAttribute("target", "_blank");
        element.setAttribute("rel", "noopener noreferrer nofollow");
      } else element.removeAttribute("href");
    }
  });
  const output = purifier.sanitize(html.slice(0, MAX_INPUT), {
    // Mail layouts depend on <style> blocks and table attributes; both are kept, cleaned.
    ADD_TAGS: ["style", "center", "font"],
    ADD_ATTR: [
      "bgcolor",
      "align",
      "valign",
      "cellpadding",
      "cellspacing",
      "border",
      "color",
      "face",
      "size",
    ],
    FORBID_TAGS: [
      "script",
      "iframe",
      "frame",
      "frameset",
      "object",
      "embed",
      "applet",
      "form",
      "input",
      "button",
      "select",
      "option",
      "textarea",
      "base",
      "meta",
      "link",
      "svg",
      "math",
      "template",
      "audio",
      "video",
      "source",
      "track",
      "portal",
    ],
    FORBID_ATTR: ["action", "formaction", "ping", "srcdoc", "xlink:href", "id", "name"],
    ALLOW_DATA_ATTR: false,
    // DOMPurify's own shape (scheme-less values such as "#fff" pass), limited to these schemes.
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
    FORCE_BODY: true,
  });
  purifier.removeAllHooks();
  const trimmed = output.trim();
  return {
    html: trimmed && trimmed.length <= MAX_OUTPUT ? trimmed : null,
    remoteBlocked: blocked.remote,
  };
}
