-- Shared product library: custom-plan members get their own copy of the assigning admin's products.
-- A copy remembers its source product and the values the last sync wrote (to tell member edits apart).

-- AlterTable
ALTER TABLE "products" ADD COLUMN "library_source_id" UUID,
ADD COLUMN "library_snapshot" JSONB;

-- One copy per member and source product, deleted copies included (a deleted copy is never re-added).
CREATE UNIQUE INDEX "products_one_copy_per_library_source" ON "products"("user_id", "library_source_id") WHERE "library_source_id" IS NOT NULL;
