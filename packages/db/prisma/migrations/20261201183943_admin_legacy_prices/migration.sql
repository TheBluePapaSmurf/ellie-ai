-- AlterTable
ALTER TABLE "billing_plans" ADD COLUMN     "legacy_price_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
