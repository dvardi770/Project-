-- Weights the platform's foundry records for a piece it makes: the model maker's CAD and the
-- finished casting, to compare with the grams the piece was priced at.
ALTER TABLE "casting_orders" ADD COLUMN     "cadGrams" DECIMAL(8,2),
ADD COLUMN     "castGrams" DECIMAL(8,2),
ADD COLUMN     "weighedAt" TIMESTAMPTZ(3);

ALTER TABLE "casting_orders" ADD CONSTRAINT "casting_orders_weights_positive"
  CHECK (("cadGrams" IS NULL OR "cadGrams" > 0) AND ("castGrams" IS NULL OR "castGrams" > 0));
