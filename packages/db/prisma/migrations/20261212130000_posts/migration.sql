-- Post templates: one row per post (template, choice, hook, plan) and bulk post batches.
CREATE TABLE "posts" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "job_id" UUID NOT NULL,
    "batch_id" UUID,
    "purpose" TEXT NOT NULL DEFAULT 'content',
    "template_id" TEXT NOT NULL,
    "template_version" INTEGER NOT NULL,
    "slide_count" INTEGER NOT NULL,
    "product_shot" TEXT NOT NULL,
    "variant" TEXT,
    "language" TEXT NOT NULL,
    "hook" TEXT NOT NULL,
    "caption" TEXT NOT NULL,
    "hashtags" TEXT[],
    "plan" JSONB NOT NULL,
    "offer" JSONB,
    "planner_version" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "posts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "posts_job_id_key" ON "posts"("job_id");
CREATE INDEX "posts_user_id_created_at_idx" ON "posts"("user_id", "created_at" DESC);
CREATE INDEX "posts_user_id_product_id_created_at_idx" ON "posts"("user_id", "product_id", "created_at" DESC);
CREATE INDEX "posts_batch_id_idx" ON "posts"("batch_id");

CREATE TABLE "post_batches" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "settings" JSONB NOT NULL,
    "total" INTEGER NOT NULL,
    "created" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "finished_at" TIMESTAMP(3),
    CONSTRAINT "post_batches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "post_batches_user_id_created_at_idx" ON "post_batches"("user_id", "created_at" DESC);
