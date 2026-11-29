-- The setting as the 3D engine draws it, so the shop draws its photos, 360° and 3D live.
ALTER TABLE "virtual_settings" ADD COLUMN     "design" JSONB;

ALTER TABLE "virtual_settings" ADD CONSTRAINT "virtual_settings_design_object"
  CHECK ("design" IS NULL OR jsonb_typeof("design") = 'object');
