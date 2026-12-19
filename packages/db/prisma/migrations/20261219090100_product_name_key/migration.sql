-- Name A–Z ignores case ("Casual" before "CURLADY"): sort and page on lower(name), kept by Postgres.
ALTER TABLE "products" ADD COLUMN "name_key" TEXT GENERATED ALWAYS AS (lower("name")) STORED;

DROP INDEX IF EXISTS "products_user_id_deleted_at_name_id_idx";

CREATE INDEX "products_user_id_deleted_at_name_key_id_idx" ON "products"("user_id", "deleted_at", "name_key", "id");
