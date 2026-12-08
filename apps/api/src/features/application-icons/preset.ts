import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { iconGlyphColor, normalizeIconColor } from "../../../../../packages/icon-colors.ts";

/** One element of a Hugeicons icon: `[tag, attributes]` on a 24 × 24 grid. */
export type IconElement = readonly [string, Readonly<Record<string, string | number>>];

const PACKAGE_INDEX = import.meta.resolve("@hugeicons/core-free-icons");
const NAME = /^[A-Z][A-Za-z0-9]{0,95}Icon$/;
const FILE = /^[A-Za-z0-9]+\.js$/;

/**
 * Export name → its module file, read from the package index once. Loading the whole set would
 * cost ~200 MB of heap; one preset needs one file.
 */
let files: Promise<Map<string, string>> | null = null;
function iconFiles() {
  files ??= readFile(new URL(PACKAGE_INDEX), "utf8").then((source) => {
    const map = new Map<string, string>();
    for (const match of source.matchAll(/^export \{ (.+) \} from '\.\/([A-Za-z0-9]+\.js)';$/gm)) {
      for (const name of match[1]!.split(", ").map((part) => part.replace(/^default as /, "")))
        if (NAME.test(name) && FILE.test(match[2]!)) map.set(name, match[2]!);
    }
    return map;
  });
  return files;
}

/** The elements of a Hugeicons free icon by export name (e.g. `Home01Icon`), or null. */
export async function presetGlyph(name: string): Promise<readonly IconElement[] | null> {
  if (!NAME.test(name)) return null;
  const file = (await iconFiles()).get(name);
  if (!file) return null;
  const module = (await import(new URL(`./${file}`, PACKAGE_INDEX).href)) as { default: unknown };
  return Array.isArray(module.default) ? (module.default as IconElement[]) : null;
}

const TAGS = new Set(["path", "circle", "rect", "ellipse", "line", "polyline", "polygon"]);
const ATTRIBUTES: Record<string, string> = {
  d: "d",
  cx: "cx",
  cy: "cy",
  r: "r",
  x: "x",
  y: "y",
  x1: "x1",
  y1: "y1",
  x2: "x2",
  y2: "y2",
  points: "points",
  width: "width",
  height: "height",
  rx: "rx",
  ry: "ry",
  opacity: "opacity",
  transform: "transform",
  fill: "fill",
  stroke: "stroke",
  strokeWidth: "stroke-width",
  strokeLinecap: "stroke-linecap",
  strokeLinejoin: "stroke-linejoin",
  fillRule: "fill-rule",
  clipRule: "clip-rule",
};
const escape = (value: string) => value.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

export const PRESET_SIZE = 512;
/** The glyph's share of the tile (24-unit grid scaled to ~55 %). */
export const PRESET_GLYPH_SHARE = 0.55;
/**
 * The stored image of a preset without a background, for clients that only show images: the
 * glyph in its colour or this ink. The dashboard draws such a glyph itself (presetGlyph).
 */
export const TRANSPARENT_FALLBACK_INK = "#1C2024";

/** Only drawing elements and their geometry and paint attributes, nothing else. */
export function sanitizeGlyph(elements: readonly IconElement[]): IconElement[] {
  return elements
    .filter(([tag]) => TAGS.has(tag))
    .map(([tag, attributes]) => [
      tag,
      Object.fromEntries(
        Object.entries(attributes).filter(
          ([key, value]) =>
            key in ATTRIBUTES && (typeof value === "number" || typeof value === "string"),
        ),
      ),
    ]);
}

/**
 * The preset as SVG. With a background: the background filling the square, the glyph centred
 * at 55 % in the colour derived from it. Without: the glyph alone on transparency, filling the
 * square, in `glyphColor` (or TRANSPARENT_FALLBACK_INK).
 */
export function presetSvg(
  elements: readonly IconElement[],
  background: string | null,
  glyphColor: string | null = null,
): string {
  const glyph = background ? iconGlyphColor(background) : (glyphColor ?? TRANSPARENT_FALLBACK_INK);
  const scale = (PRESET_SIZE * (background ? PRESET_GLYPH_SHARE : 1)) / 24;
  const offset = (PRESET_SIZE - 24 * scale) / 2;
  const children = sanitizeGlyph(elements)
    .map(([tag, attributes]) => {
      const parts = Object.entries(attributes).map(([key, raw]) => {
        const value = String(raw) === "currentColor" ? glyph : String(raw);
        return `${ATTRIBUTES[key]}="${escape(value)}"`;
      });
      return `<${tag} ${parts.join(" ")}/>`;
    })
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PRESET_SIZE}" height="${PRESET_SIZE}" viewBox="0 0 ${PRESET_SIZE} ${PRESET_SIZE}">` +
    (background
      ? `<rect width="${PRESET_SIZE}" height="${PRESET_SIZE}" fill="${background}"/>`
      : "") +
    `<g transform="translate(${offset} ${offset}) scale(${scale})" fill="none" color="${glyph}">${children}</g>` +
    `</svg>`
  );
}

export class PresetError extends Error {
  readonly code: "unknown_icon" | "invalid_color";
  constructor(code: PresetError["code"]) {
    super(code);
    this.code = code;
  }
}

/**
 * A 512 px PNG of the preset, ready for processIcon: opaque with a background (it then fills
 * the tile), transparent without one (it keeps a margin).
 */
export async function renderPreset(
  name: string,
  color: string | null,
  glyph: string | null = null,
): Promise<{
  png: Buffer;
  icon: string;
  color: string | null;
  glyphColor: string | null;
  /** Without a background: the sanitized glyph, kept so clients draw it in place. */
  glyph: IconElement[] | null;
}> {
  const background = color === null ? null : normalizeIconColor(color);
  const glyphColor = glyph === null ? null : normalizeIconColor(glyph);
  if ((color !== null && !background) || (glyph !== null && !glyphColor))
    throw new PresetError("invalid_color");
  // With a background the glyph's colour is always derived from it.
  if (background && glyphColor) throw new PresetError("invalid_color");
  const elements = await presetGlyph(name);
  if (!elements) throw new PresetError("unknown_icon");
  const image = sharp(Buffer.from(presetSvg(elements, background, glyphColor)), { density: 72 });
  const png = await (background ? image.flatten({ background }) : image).png().toBuffer();
  return {
    png,
    icon: name,
    color: background,
    glyphColor,
    glyph: background ? null : sanitizeGlyph(elements),
  };
}
