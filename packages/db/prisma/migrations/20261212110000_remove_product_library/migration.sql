-- The shared product library is removed (user decision 2026-12-07): every product belongs to the
-- account that made or imported it, so TikTok product ids never mix between accounts.
-- Existing library copies are soft-deleted (like "Delete" in Ellie: earlier generations keep working).
UPDATE "products" SET "deleted_at" = NOW() WHERE "library_source_id" IS NOT NULL AND "deleted_at" IS NULL;

-- Pins for those copies would never be picked again.
DELETE FROM "daily_pins" WHERE "product_id" IN (SELECT "id" FROM "products" WHERE "library_source_id" IS NOT NULL);

DROP INDEX IF EXISTS "products_one_copy_per_library_source";
ALTER TABLE "products" DROP COLUMN "library_source_id", DROP COLUMN "library_snapshot";
