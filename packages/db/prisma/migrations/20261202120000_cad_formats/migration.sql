-- The design library also takes STL files (and .zip archives of design files, unpacked on upload).
-- An STL and a .3dm of the same design are kept together: the second is OTHER_FORMAT of the first.

-- CreateEnum
CREATE TYPE "CadFormat" AS ENUM ('RHINO', 'STL');

-- AlterEnum
ALTER TYPE "CadFileStatus" ADD VALUE 'OTHER_FORMAT';

-- DropIndex
DROP INDEX "cad_files_tenantId_stoneCount_sizeMaxMm_idx";

-- AlterTable
ALTER TABLE "cad_files" ADD COLUMN     "format" "CadFormat" NOT NULL DEFAULT 'RHINO';

-- CreateIndex
CREATE INDEX "cad_files_tenantId_sizeMaxMm_idx" ON "cad_files"("tenantId", "sizeMaxMm");

