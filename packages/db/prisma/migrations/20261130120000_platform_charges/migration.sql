-- What the platform charges stores beyond the subscription (a share of each ring-builder sale,
-- and made-to-order work), and the daily metal prices that made-to-order work is priced from.

-- CreateEnum
CREATE TYPE "ChargeKind" AS ENUM ('TRANSACTION_FEE', 'MANUFACTURING');

-- CreateEnum
CREATE TYPE "ChargeStatus" AS ENUM ('PENDING', 'BILLED', 'FAILED');

-- CreateEnum
CREATE TYPE "SpotMetal" AS ENUM ('GOLD', 'PLATINUM', 'PALLADIUM', 'SILVER');

-- AlterTable
ALTER TABLE "casting_orders" ADD COLUMN     "manufacturingQuote" JSONB;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN     "shopifyUsageLineItemId" TEXT,
ADD COLUMN     "transactionFeePercent" DECIMAL(5,2);

-- CreateTable
CREATE TABLE "platform_charges" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "tenantId" UUID NOT NULL,
    "kind" "ChargeKind" NOT NULL,
    "castingOrderId" UUID,
    "description" TEXT NOT NULL,
    "basis" DECIMAL(12,2) NOT NULL,
    "ratePercent" DECIMAL(6,3) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" "ChargeStatus" NOT NULL DEFAULT 'PENDING',
    "provider" TEXT,
    "externalId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "billedAt" TIMESTAMPTZ(3),

    CONSTRAINT "platform_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "metal_prices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "metal" "SpotMetal" NOT NULL,
    "usdPerOunce" DECIMAL(12,4) NOT NULL,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "metal_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "platform_charges_status_createdAt_idx" ON "platform_charges"("status", "createdAt");

-- CreateIndex
CREATE INDEX "platform_charges_tenantId_createdAt_idx" ON "platform_charges"("tenantId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "platform_charges_castingOrderId_kind_key" ON "platform_charges"("castingOrderId", "kind");

-- CreateIndex
CREATE INDEX "metal_prices_metal_fetchedAt_idx" ON "metal_prices"("metal", "fetchedAt" DESC);

-- AddForeignKey
ALTER TABLE "platform_charges" ADD CONSTRAINT "platform_charges_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_charges" ADD CONSTRAINT "platform_charges_castingOrderId_fkey" FOREIGN KEY ("castingOrderId") REFERENCES "casting_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Amounts are never negative; a fee rate is a percentage; prices are positive.
ALTER TABLE "platform_charges" ADD CONSTRAINT "platform_charges_amounts"
  CHECK ("amount" >= 0 AND "basis" >= 0 AND "ratePercent" >= 0);
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_transaction_fee_percent"
  CHECK ("transactionFeePercent" IS NULL OR ("transactionFeePercent" >= 0 AND "transactionFeePercent" <= 100));
ALTER TABLE "metal_prices" ADD CONSTRAINT "metal_prices_positive" CHECK ("usdPerOunce" > 0);
