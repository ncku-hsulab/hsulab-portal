import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import * as hugeicons from "@hugeicons/core-free-icons";
import { applyIconPreset, removeIcon } from "../src/api/client";
import type { DirectoryApp } from "../src/api/contract";
import {
  aliasIndex,
  buildCatalog,
  moveInGrid,
  searchCatalog,
  words,
} from "../src/features/applications/lib/icon-catalog";
import { AppRow } from "../src/features/apps/components/app-row";
import { GlyphIcon, LinkIcon } from "../src/components/link-icon";
import { contrastRatio, ICON_SWATCHES, iconGlyphColor } from "../src/lib/icon-colors";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("one catalog entry per glyph, named by its shortest …Icon export", () => {
  const glyph = [["path", { d: "M0 0" }]];
  const other = [["circle", { r: 1 }]];
  const catalog = buildCatalog({
    Add01Icon: glyph,
    AddIcon: glyph,
    Add: glyph,
    AddFreeIcons: glyph,
    Plus: glyph,
    CircleIcon: other,
    notAnIcon: "x",
  });
  expect(catalog.map((icon) => icon.name)).toEqual(["AddIcon", "CircleIcon"]);
  expect(catalog[0]?.label).toBe("add");
  expect(aliasIndex(catalog).get("Add01Icon")?.name).toBe("AddIcon");
  // Any alias finds the glyph; every word must match.
  expect(searchCatalog(catalog, "plus").map((icon) => icon.name)).toEqual(["AddIcon"]);
  expect(searchCatalog(catalog, "add 01").map((icon) => icon.name)).toEqual(["AddIcon"]);
  expect(searchCatalog(catalog, "add circle")).toEqual([]);
  expect(searchCatalog(catalog, "  ")).toHaveLength(2);
  expect(words("ArrowDown01")).toBe("arrow down 01");
});

test("the real free set gives thousands of distinct glyphs, each a valid preset name", () => {
  const catalog = buildCatalog(hugeicons as unknown as Record<string, unknown>);
  expect(catalog.length).toBeGreaterThan(5000);
  expect(new Set(catalog.map((icon) => icon.name)).size).toBe(catalog.length);
  for (const icon of catalog) expect(icon.name).toMatch(/^[A-Z][A-Za-z0-9]{0,95}Icon$/);
  expect(searchCatalog(catalog, "home 01").some((icon) => icon.search.includes("home01icon"))).toBe(
    true,
  );
});

test("arrow keys, page keys, Home and End move through the grid", () => {
  expect(moveInGrid("ArrowRight", 0, 20, 6, 3)).toBe(1);
  expect(moveInGrid("ArrowLeft", 0, 20, 6, 3)).toBe(0);
  expect(moveInGrid("ArrowDown", 3, 20, 6, 3)).toBe(9);
  expect(moveInGrid("ArrowDown", 17, 20, 6, 3)).toBe(19);
  expect(moveInGrid("ArrowUp", 9, 20, 6, 3)).toBe(3);
  expect(moveInGrid("PageDown", 0, 20, 6, 3)).toBe(18);
  expect(moveInGrid("End", 0, 20, 6, 3)).toBe(19);
  expect(moveInGrid("Home", 12, 20, 6, 3)).toBe(0);
  expect(moveInGrid("a", 1, 20, 6, 3)).toBeNull();
  expect(moveInGrid("ArrowDown", 0, 0, 6, 3)).toBeNull();
});

test("the preview uses the API's colour rule: swatches keep a tinted glyph at 4.5:1", () => {
  for (const swatch of ICON_SWATCHES)
    expect(contrastRatio(swatch, iconGlyphColor(swatch))).toBeGreaterThanOrEqual(4.5);
  expect(iconGlyphColor("#FFC53D")).not.toBe("#111111");
});

test("presets and removals go to the app's or the link's icon with compare-and-swap", async () => {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return Response.json({ ok: true, iconId: "6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11" });
  }) as typeof fetch;
  await applyIconPreset({ appId: "a" }, { icon: "Home01Icon", color: "#1D5FD1" }, null);
  await applyIconPreset(
    { appId: "a", linkId: "l" },
    { icon: "Home01Icon", color: null, glyphColor: null },
    "x",
  );
  await removeIcon({ appId: "a", linkId: "l" }, "x");
  expect(seen.map((call) => call.url)).toEqual([
    "/api/v1/admin/apps/a/icon/preset",
    "/api/v1/admin/apps/a/links/l/icon/preset",
    "/api/v1/admin/apps/a/links/l/icon/remove",
  ]);
  const headers = (index: number) => seen[index]?.init?.headers as Record<string, string>;
  expect(headers(0)["If-Match"]).toBe("none");
  expect(headers(1)["If-Match"]).toBe("x");
  // An app's body never carries a glyph colour; a link's may leave out the background.
  expect(JSON.parse(String(seen[0]?.init?.body))).toEqual({
    icon: "Home01Icon",
    color: "#1D5FD1",
  });
  expect(JSON.parse(String(seen[1]?.init?.body))).toEqual({
    icon: "Home01Icon",
    color: null,
    glyphColor: null,
  });
});

test("我的應用 shows a link's icon before its label only when it has one", () => {
  const app: DirectoryApp = {
    id: "1d9e6d63-8a03-4d63-806b-97cb745a8b3c",
    slug: "docs",
    name: "Docs",
    description: "",
    category: "文件",
    type: "BOOKMARK",
    url: "https://docs.example.org/",
    favorite: false,
    lastOpenedAt: null,
    maintenance: null,
    iconId: null,
    links: [
      {
        id: "6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11",
        label: "區網",
        url: "http://10.70.1.20/",
        iconId: "7f941da8-4cb9-4f5d-baff-aa7b8db5b85c",
        iconGlyph: null,
      },
      {
        id: "8b2a1c3d-0b8e-4d1b-9a43-7a0b1f2d9c11",
        label: "外部",
        url: "https://out.example.org/",
        iconId: null,
        iconGlyph: null,
      },
    ],
    section: "category",
    owner: null,
    sortOrder: 0,
  };
  const html = renderToStaticMarkup(
    <AppRow app={app} saving={false} onFavorite={() => undefined} onOpen={() => undefined} />,
  );
  const images = html.match(/<img[^>]*links\/[^>]*>/g) ?? [];
  expect(images).toHaveLength(1);
  expect(images[0]).toContain(
    `/api/v1/apps/${app.id}/links/6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11/icon?v=7f941da8`,
  );
  expect(html.indexOf("links/6a0c2a51")).toBeLessThan(html.indexOf(">區網<"));
});

test("a link icon without a background is drawn in place in the chip's text colour", () => {
  const glyph = {
    elements: [
      { tag: "path", attributes: { d: "M3 12h18", stroke: "currentColor", strokeWidth: 1.5 } },
      { tag: "script", attributes: { src: "x" } },
      { tag: "circle", attributes: { cx: 12, cy: 12, r: 3, onClick: "x" } },
    ],
    color: null,
  };
  const ink = renderToStaticMarkup(<GlyphIcon glyph={glyph} />);
  expect(ink).toContain('<path d="M3 12h18" stroke="currentColor" stroke-width="1.5">');
  expect(ink).toContain("<circle");
  expect(ink).not.toContain("script");
  expect(ink).not.toContain("onClick");
  expect(ink).not.toContain("style=");
  const tinted = renderToStaticMarkup(<GlyphIcon glyph={{ ...glyph, color: "#C62A36" }} />);
  expect(tinted).toContain('style="color:#C62A36"');
  expect(renderToStaticMarkup(<GlyphIcon glyph={{ ...glyph, color: "red;x" }} />)).not.toContain(
    "style=",
  );
  // In a 我的應用 row the glyph replaces the image.
  const html = renderToStaticMarkup(
    <LinkIcon
      appId="a"
      link={{ id: "l", iconId: "6a0c2a51-0b8e-4d1b-9a43-7a0b1f2d9c11", iconGlyph: glyph }}
    />,
  );
  expect(html).toContain("<svg");
  expect(html).not.toContain("<img");
});
