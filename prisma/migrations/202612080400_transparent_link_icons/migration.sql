-- A link's 圖示庫 preset may have no background: the glyph sits on the chip, in the chip's text
-- colour (presetGlyphColor null) or a chosen #RRGGBB. With a background the glyph colour is
-- still derived from it, so presetGlyphColor stays null there. presetGlyph keeps the sanitized
-- glyph of a preset without a background, so 我的應用 draws it in place.
-- AlterTable
ALTER TABLE "ApplicationIconObject" ADD COLUMN     "presetGlyph" JSONB,
ADD COLUMN     "presetGlyphColor" VARCHAR(7);

ALTER TABLE "ApplicationIconObject" DROP CONSTRAINT "ApplicationIconObject_preset_check";
ALTER TABLE "ApplicationIconObject" ADD CONSTRAINT "ApplicationIconObject_preset_check" CHECK (
  ("presetIcon" IS NULL AND "presetColor" IS NULL AND "presetGlyphColor" IS NULL AND "presetGlyph" IS NULL)
  OR (
    "presetIcon" IS NOT NULL AND "presetColor" ~ '^#[0-9A-F]{6}$'
    AND "presetGlyphColor" IS NULL AND "presetGlyph" IS NULL
  )
  OR (
    "presetIcon" IS NOT NULL AND "presetColor" IS NULL AND jsonb_typeof("presetGlyph") = 'array'
    AND ("presetGlyphColor" IS NULL OR "presetGlyphColor" ~ '^#[0-9A-F]{6}$')
  )
);
