-- A user's own prompt templates ("My templates"): a master prompt (positive + negative) plus what
-- it may be combined with (scene presets, on-image texts, products).

CREATE TABLE "custom_templates" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "positive_prompt" TEXT NOT NULL,
    "negative_prompt" TEXT NOT NULL DEFAULT '',
    "person" BOOLEAN NOT NULL DEFAULT false,
    "scene" JSONB NOT NULL,
    "text" JSONB NOT NULL,
    "product_ids" JSONB,
    "aspect_ratio" TEXT NOT NULL,
    "standard_negatives" BOOLEAN NOT NULL DEFAULT true,
    "safe_area" BOOLEAN NOT NULL DEFAULT true,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "custom_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "custom_templates_user_id_deleted_at_created_at_idx" ON "custom_templates"("user_id", "deleted_at", "created_at" DESC);
