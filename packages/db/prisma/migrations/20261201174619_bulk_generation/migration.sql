-- AlterTable
ALTER TABLE "generation_items" ADD COLUMN     "product_id" UUID;

-- AlterTable
ALTER TABLE "generation_jobs" ALTER COLUMN "product_id" DROP NOT NULL;

-- Backfill: items created before bulk support belong to their job's product.
UPDATE "generation_items" i SET "product_id" = j."product_id" FROM "generation_jobs" j WHERE i."job_id" = j."id" AND i."product_id" IS NULL;
