-- Extra links get their own icon, stored like app icons (one ApplicationIconObject each), and an
-- icon object remembers the 圖示庫 preset it was made from: the Hugeicons name and the tile's
-- #RRGGBB background (the glyph colour is derived from it). Uploaded images leave both null.
-- AlterTable
ALTER TABLE "ApplicationIconObject" ADD COLUMN     "presetColor" VARCHAR(7),
ADD COLUMN     "presetIcon" VARCHAR(100);

ALTER TABLE "ApplicationIconObject" ADD CONSTRAINT "ApplicationIconObject_preset_check" CHECK (
  ("presetIcon" IS NULL AND "presetColor" IS NULL)
  OR ("presetIcon" IS NOT NULL AND "presetColor" ~ '^#[0-9A-F]{6}$')
);

-- AlterTable
ALTER TABLE "ApplicationLink" ADD COLUMN     "iconId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "ApplicationLink_iconId_key" ON "ApplicationLink"("iconId");

-- AddForeignKey
ALTER TABLE "ApplicationLink" ADD CONSTRAINT "ApplicationLink_iconId_fkey" FOREIGN KEY ("iconId") REFERENCES "ApplicationIconObject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
