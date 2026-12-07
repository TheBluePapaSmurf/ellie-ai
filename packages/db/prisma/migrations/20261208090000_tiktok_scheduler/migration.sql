-- TikTok Studio scheduling through the Chrome extension: product link ids, extension access
-- tokens and the scheduled-post tasks of Daily Drops (tiktok_post_tasks).

-- AlterTable
-- IF NOT EXISTS: some local databases already have this column from an earlier experiment.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "tiktok_product_id" TEXT;

-- CreateTable
CREATE TABLE "extension_tokens" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extension_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tiktok_post_tasks" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "run_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "product_name" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "scheduled_at" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lease_until" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "product_linked" BOOLEAN,
    "step" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tiktok_post_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "extension_tokens_token_hash_key" ON "extension_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "extension_tokens_user_id_revoked_at_idx" ON "extension_tokens"("user_id", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "tiktok_post_tasks_entry_id_key" ON "tiktok_post_tasks"("entry_id");

-- CreateIndex
CREATE INDEX "tiktok_post_tasks_user_id_run_id_scheduled_at_idx" ON "tiktok_post_tasks"("user_id", "run_id", "scheduled_at");

-- AddForeignKey
ALTER TABLE "extension_tokens" ADD CONSTRAINT "extension_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
