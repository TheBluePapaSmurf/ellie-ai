-- AlterTable
ALTER TABLE "media_assets" ADD COLUMN     "display_key" TEXT,
ADD COLUMN     "display_variants" JSONB,
ADD COLUMN     "edited_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "media_edits" (
    "asset_id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "media_edits_pkey" PRIMARY KEY ("asset_id")
);

-- CreateTable
CREATE TABLE "media_exports" (
    "id" UUID NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "asset_ids" TEXT[],
    "storage_key" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "media_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "media_edits_user_id_idx" ON "media_edits"("user_id");

-- CreateIndex
CREATE INDEX "media_exports_user_id_created_at_idx" ON "media_exports"("user_id", "created_at" DESC);
