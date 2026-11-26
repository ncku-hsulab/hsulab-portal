import { useEffect, useRef, useState } from "react";

/**
 * Policy inside the frame: nothing may load or run. Styles are inline, images only `data:`.
 * The server already removed scripts, handlers and remote URLs; this is the second layer.
 */
const policy =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'";

const frameDocument = (html: string) => `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="referrer" content="no-referrer">
<base target="_blank">
<style>
  html { color-scheme: light; }
  body { margin: 0; padding: 4px 2px 16px; color: #1d1f1b; background: transparent;
    font: 15px/1.6 system-ui, -apple-system, "Noto Sans TC", sans-serif; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; }
  pre { white-space: pre-wrap; }
</style></head><body>${html}</body></html>`;

/**
 * Sanitized message HTML in an isolated frame. `sandbox` without `allow-scripts` means no
 * code runs at all; `allow-same-origin` only lets this page measure the content's height.
 * Links open in a new tab outside the sandbox, without a referrer.
 */
export function MailHtmlFrame({ html, title }: { html: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let observer: ResizeObserver | null = null;
    const measure = () => {
      const body = element.contentDocument?.body;
      if (!body) return;
      setHeight(Math.ceil(body.scrollHeight) + 2);
      if (!observer) {
        observer = new ResizeObserver(() => setHeight(Math.ceil(body.scrollHeight) + 2));
        observer.observe(body);
      }
    };
    element.addEventListener("load", measure);
    measure();
    return () => {
      element.removeEventListener("load", measure);
      observer?.disconnect();
    };
  }, [html]);

  return (
    <iframe
      ref={frame}
      title={title}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={frameDocument(html)}
      style={{ height }}
      className="block w-full border-0 bg-transparent"
    />
  );
}
