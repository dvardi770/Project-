-- The metal volume of each design file, so the same design is found even in a file saved turned another
-- way (STL files for printing are often tilted).

-- AlterTable
ALTER TABLE "cad_files" ADD COLUMN     "volumeMm3" DECIMAL(10,1);

-- CreateIndex
CREATE INDEX "cad_files_tenantId_volumeMm3_idx" ON "cad_files"("tenantId", "volumeMm3");

