-- Import from the seller's own TikTok Shop: the values last taken from the shop per product
-- (to tell seller edits apart), one live product per shop product, and the import runs.

-- AlterTable
ALTER TABLE "products" ADD COLUMN "shop_snapshot" JSONB,
ADD COLUMN "imported_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "product_imports" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "page_token" TEXT,
    "created" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "unchanged" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "conflicts" JSONB NOT NULL DEFAULT '[]',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "product_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_imports_user_id_created_at_idx" ON "product_imports"("user_id", "created_at" DESC);

-- One queued/running import per user.
CREATE UNIQUE INDEX "product_imports_one_active_per_user" ON "product_imports" ("user_id") WHERE "status" IN ('queued', 'running');

-- One live product per shop product and user. Stop (instead of guessing which product wins) when
-- a seller already has two live products with the same TikTok Shop id: fix those rows by hand.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "products"
    WHERE "deleted_at" IS NULL AND "tiktok_product_id" IS NOT NULL
    GROUP BY "user_id", "tiktok_product_id" HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'products: duplicate live TikTok Shop product ids per user; clear tiktok_product_id on the extra rows, then deploy again';
  END IF;
END $$;
CREATE UNIQUE INDEX "products_one_live_per_shop_product" ON "products" ("user_id", "tiktok_product_id") WHERE "deleted_at" IS NULL AND "tiktok_product_id" IS NOT NULL;
