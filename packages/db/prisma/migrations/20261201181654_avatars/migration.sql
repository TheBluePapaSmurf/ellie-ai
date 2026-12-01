-- AlterTable
ALTER TABLE "generation_jobs" ADD COLUMN     "avatar_id" UUID,
ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'content',
ADD COLUMN     "subject_id" UUID;

-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'content';

-- CreateTable
CREATE TABLE "avatars" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "attributes" JSONB NOT NULL,
    "status" TEXT NOT NULL,
    "model_key" TEXT NOT NULL,
    "portrait_asset_id" UUID,
    "pending_job_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "avatars_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "avatars_user_id_deleted_at_created_at_idx" ON "avatars"("user_id", "deleted_at", "created_at" DESC);
