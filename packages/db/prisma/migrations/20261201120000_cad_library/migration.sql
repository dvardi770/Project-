-- The design library: ring and band CAD files a store uploads (the files are kept in CAD storage,
-- not here), with what the reader found in each, for sorting and for spotting the same design twice.

-- CreateEnum
CREATE TYPE "CadKind" AS ENUM ('RING', 'BAND', 'OTHER');

-- CreateEnum
CREATE TYPE "CadFileStatus" AS ENUM ('READY', 'DUPLICATE', 'CHECK_KIND', 'NOT_A_RING', 'UNREADABLE');

-- CreateTable
CREATE TABLE "cad_files" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "folder" TEXT,
    "chosenKind" "CadKind",
    "kind" "CadKind" NOT NULL,
    "kindReason" TEXT NOT NULL,
    "status" "CadFileStatus" NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT,
    "facts" JSONB,
    "stoneCount" INTEGER,
    "sizeMaxMm" DECIMAL(6,2),
    "duplicateOfId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cad_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cad_files_tenantId_stoneCount_sizeMaxMm_idx" ON "cad_files"("tenantId", "stoneCount", "sizeMaxMm");

-- CreateIndex
CREATE INDEX "cad_files_tenantId_status_createdAt_idx" ON "cad_files"("tenantId", "status", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "cad_files_tenantId_sha256_key" ON "cad_files"("tenantId", "sha256");

-- AddForeignKey
ALTER TABLE "cad_files" ADD CONSTRAINT "cad_files_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cad_files" ADD CONSTRAINT "cad_files_duplicateOfId_fkey" FOREIGN KEY ("duplicateOfId") REFERENCES "cad_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "cad_files" ADD CONSTRAINT "cad_files_size_check" CHECK ("sizeBytes" >= 0 AND ("stoneCount" IS NULL OR "stoneCount" >= 0));
ALTER TABLE "cad_files" ADD CONSTRAINT "cad_files_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$');
