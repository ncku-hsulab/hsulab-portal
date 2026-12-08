/** One Hugeicons glyph: `[tag, attributes]` on a 24 × 24 grid. */
export type IconData = readonly (readonly [string, Readonly<Record<string, string | number>>])[];

/** One glyph of 圖示庫: the export name sent to the API, and every alias for search. */
export type CatalogIcon = {
  name: string;
  /** Every `…Icon` export name of the glyph (a stored preset may use any of them). */
  aliases: string[];
  label: string;
  search: string;
  data: IconData;
};

/**
 * The free set has several export names per glyph (`AddIcon`, `Add01Icon`, `Add`,
 * `AddFreeIcons`). One entry per glyph, named by its shortest `…Icon` name; search matches any.
 */
export function buildCatalog(module: Record<string, unknown>): CatalogIcon[] {
  const byGlyph = new Map<unknown, string[]>();
  for (const [name, value] of Object.entries(module)) {
    if (!Array.isArray(value)) continue;
    const names = byGlyph.get(value);
    if (names) names.push(name);
    else byGlyph.set(value, [name]);
  }
  const icons: CatalogIcon[] = [];
  for (const [value, names] of byGlyph) {
    const named = names
      .filter((name) => /^[A-Z][A-Za-z0-9]*Icon$/.test(name))
      .sort((a, b) => a.length - b.length || a.localeCompare(b));
    const name = named[0];
    if (!name) continue;
    icons.push({
      name,
      aliases: named,
      label: words(name.replace(/Icon$/, "")),
      search: names.map((alias) => alias.toLowerCase()).join(" "),
      data: value as IconData,
    });
  }
  return icons.sort((a, b) => a.name.localeCompare(b.name));
}

/** Each `…Icon` export name → its glyph's entry. */
export const aliasIndex = (icons: readonly CatalogIcon[]) =>
  new Map(icons.flatMap((icon) => icon.aliases.map((alias) => [alias, icon] as const)));

/** `ArrowDown01` → `arrow down 01`, the accessible name of a glyph. */
export function words(name: string): string {
  return name
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .replace(/([0-9])([A-Za-z])/g, "$1 $2")
    .toLowerCase();
}

/** Every word of the query must appear in one of the glyph's names (spaces ignored inside them). */
export function searchCatalog(icons: readonly CatalogIcon[], query: string): CatalogIcon[] {
  const terms = query
    .toLowerCase()
    .split(/[\s,]+/)
    .map((term) => term.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  if (!terms.length) return [...icons];
  return icons.filter((icon) => terms.every((term) => icon.search.includes(term)));
}

/** Where a key moves the active cell of a grid with `columns` per row; null when it does not. */
export function moveInGrid(
  key: string,
  index: number,
  count: number,
  columns: number,
  pageRows: number,
): number | null {
  if (!count) return null;
  const clamp = (value: number) => Math.min(count - 1, Math.max(0, value));
  switch (key) {
    case "ArrowRight":
      return clamp(index + 1);
    case "ArrowLeft":
      return clamp(index - 1);
    case "ArrowDown":
      return clamp(index + columns);
    case "ArrowUp":
      return clamp(index - columns);
    case "PageDown":
      return clamp(index + columns * pageRows);
    case "PageUp":
      return clamp(index - columns * pageRows);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
