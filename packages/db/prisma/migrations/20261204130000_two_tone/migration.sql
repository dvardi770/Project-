-- Two-tone rings: the head (which holds the centre stone) in another metal than the band.
ALTER TABLE "virtual_setting_variants" ADD COLUMN "headMetal" "MetalType";
ALTER TABLE "casting_orders" ADD COLUMN "headMetal" "MetalType";

DROP INDEX "virtual_setting_variants_settingId_metal_key";
CREATE UNIQUE INDEX "virtual_setting_variants_settingId_metal_headMetal_key" ON "virtual_setting_variants"("settingId", "metal", "headMetal");

-- NULLs are distinct in Postgres: one single-metal variant per metal, by hand.
CREATE UNIQUE INDEX "virtual_setting_variants_one_metal_key" ON "virtual_setting_variants"("settingId", "metal") WHERE "headMetal" IS NULL;

-- A head metal is only set when it differs from the band's.
ALTER TABLE "virtual_setting_variants" ADD CONSTRAINT "virtual_setting_variants_two_tone"
  CHECK ("headMetal" IS NULL OR "headMetal" <> "metal");
ALTER TABLE "casting_orders" ADD CONSTRAINT "casting_orders_two_tone"
  CHECK ("headMetal" IS NULL OR ("metal" IS NOT NULL AND "headMetal" <> "metal"));
