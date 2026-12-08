import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { iconGlyphColor, normalizeIconColor } from "../../../../../packages/icon-colors.ts";

/** One element of a Hugeicons icon: `[tag, attributes]` on a 24 × 24 grid. */
type IconElement = readonly [string, Readonly<Record<string, string | number>>];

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

/** The tile as SVG: the background filling the square, the glyph centred in its derived colour. */
export function presetSvg(elements: readonly IconElement[], background: string): string {
  const glyph = iconGlyphColor(background);
  const scale = (PRESET_SIZE * PRESET_GLYPH_SHARE) / 24;
  const offset = (PRESET_SIZE - 24 * scale) / 2;
  const children = elements
    .filter(([tag]) => TAGS.has(tag))
    .map(([tag, attributes]) => {
      const parts = Object.entries(attributes)
        .filter(([key]) => key in ATTRIBUTES)
        .map(([key, raw]) => {
          const value = String(raw) === "currentColor" ? glyph : String(raw);
          return `${ATTRIBUTES[key]}="${escape(value)}"`;
        });
      return `<${tag} ${parts.join(" ")}/>`;
    })
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PRESET_SIZE}" height="${PRESET_SIZE}" viewBox="0 0 ${PRESET_SIZE} ${PRESET_SIZE}">` +
    `<rect width="${PRESET_SIZE}" height="${PRESET_SIZE}" fill="${background}"/>` +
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

/** A 512 px opaque PNG of the preset, ready for processIcon (which then fills the tile). */
export async function renderPreset(
  name: string,
  color: string,
): Promise<{ png: Buffer; icon: string; color: string }> {
  const background = normalizeIconColor(color);
  if (!background) throw new PresetError("invalid_color");
  const elements = await presetGlyph(name);
  if (!elements) throw new PresetError("unknown_icon");
  const png = await sharp(Buffer.from(presetSvg(elements, background)), { density: 72 })
    .flatten({ background })
    .png()
    .toBuffer();
  return { png, icon: name, color: background };
}
