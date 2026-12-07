-- Eternity builder styles: the store's eternity band files from the design library, converted by
-- the worker and rebuilt by the builder in any stone shape, stone size and ring size.

-- CreateTable
CREATE TABLE "eternity_styles" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "cadId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "shape" TEXT,
    "readyAt" TIMESTAMPTZ(3),
    "error" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "eternity_styles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "eternity_styles_tenantId_isActive_position_idx" ON "eternity_styles"("tenantId", "isActive", "position");

-- CreateIndex
CREATE UNIQUE INDEX "eternity_styles_tenantId_cadId_key" ON "eternity_styles"("tenantId", "cadId");

-- AddForeignKey
ALTER TABLE "eternity_styles" ADD CONSTRAINT "eternity_styles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eternity_styles" ADD CONSTRAINT "eternity_styles_cadId_fkey" FOREIGN KEY ("cadId") REFERENCES "cad_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

