-- Showcase import: the Chrome extension reads the creator's TikTok showcase (affiliate products)
-- and Ellie imports it through the same pipeline as the own-shop import.

ALTER TABLE "product_imports" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'shop';

CREATE TABLE "showcase_products" (
    "user_id" TEXT NOT NULL,
    "tiktok_product_id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "hash" TEXT NOT NULL,
    "sync_id" UUID NOT NULL,
    "seen_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "showcase_products_pkey" PRIMARY KEY ("user_id","tiktok_product_id")
);
