import { useState } from "react";
import { cn } from "@ncku-hsulab/ui/lib/utils";

/** Where a link's icon is read; the API rechecks who may see the link on every read. */
export const linkIconSource = (appId: string, link: { id: string; iconId: string | null }) =>
  link.iconId
    ? `/api/v1/apps/${encodeURIComponent(appId)}/links/${encodeURIComponent(link.id)}/icon?v=${link.iconId}`
    : null;

/** A link icon without a background: SVG elements on a 24 × 24 grid and an optional colour. */
export type IconGlyph = {
  elements: { tag: string; attributes: Record<string, string | number> }[];
  color: string | null;
};

const TAGS = new Set(["path", "circle", "rect", "ellipse", "line", "polyline", "polygon"]);
const ATTRIBUTES = new Set([
  ..."d cx cy r x y x1 y1 x2 y2 points width height rx ry opacity transform".split(" "),
  ..."fill stroke strokeWidth strokeLinecap strokeLinejoin fillRule clipRule".split(" "),
]);
const COLOR = /^#[0-9A-F]{6}$/;

/**
 * Draws a glyph in place, in `color` or the text colour around it (light and dark). Only drawing
 * tags and geometry/paint attributes are kept, whatever the API sends.
 */
export function GlyphIcon({ glyph, className }: { glyph: IconGlyph; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      className={cn("size-4 shrink-0", className)}
      style={glyph.color && COLOR.test(glyph.color) ? { color: glyph.color } : undefined}
    >
      {glyph.elements
        .filter((element) => TAGS.has(element.tag))
        .map(({ tag, attributes }, index) => {
          const Tag = tag as "path";
          const props = Object.fromEntries(
            Object.entries(attributes).filter(([key]) => ATTRIBUTES.has(key)),
          );
          return <Tag key={index} {...props} />;
        })}
    </svg>
  );
}

/**
 * A link's own icon: a 圖示庫 glyph without a background is drawn in place in the chip's text
 * colour (or its own); otherwise the stored image. Nothing when the link has none or the image
 * cannot be read. Size from `className` (16 px on a 我的應用 chip).
 */
export function LinkIcon({
  appId,
  link,
  className,
}: {
  appId: string;
  link: { id: string; iconId: string | null; iconGlyph?: IconGlyph | null };
  className?: string;
}) {
  const source = linkIconSource(appId, link);
  const [failed, setFailed] = useState<string | null>(null);
  if (link.iconGlyph) return <GlyphIcon glyph={link.iconGlyph} className={className} />;
  if (!source || failed === source) return null;
  return (
    <img
      src={source}
      alt=""
      aria-hidden
      width={128}
      height={128}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(source)}
      className={cn(
        "size-4 shrink-0 rounded-[24%] object-contain ring-1 ring-foreground/8",
        className,
      )}
    />
  );
}
