-- CreateTable
CREATE TABLE "ai_models" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_model_id" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "description" TEXT,
    "capabilities" TEXT[],
    "aspect_ratios" TEXT[],
    "max_reference_images" INTEGER NOT NULL,
    "reference_roles" TEXT[],
    "quality_options" JSONB NOT NULL,
    "rate_limit_rpm" INTEGER NOT NULL,
    "max_concurrency" INTEGER NOT NULL,
    "timeout_ms" INTEGER NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prompt_presets" (
    "id" UUID NOT NULL,
    "category" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "prompt_fragment" TEXT NOT NULL,
    "negative_fragment" TEXT,
    "model_overrides" JSONB NOT NULL DEFAULT '{}',
    "data" JSONB NOT NULL DEFAULT '{}',
    "preview_image_key" TEXT,
    "tags" TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "prompt_presets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_models_key_key" ON "ai_models"("key");

-- CreateIndex
CREATE INDEX "ai_models_enabled_sort_order_idx" ON "ai_models"("enabled", "sort_order");

-- CreateIndex
CREATE INDEX "prompt_presets_enabled_category_idx" ON "prompt_presets"("enabled", "category");

-- CreateIndex
CREATE UNIQUE INDEX "prompt_presets_category_key_version_key" ON "prompt_presets"("category", "key", "version");
