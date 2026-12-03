-- AlterTable
ALTER TABLE "avatars" ADD COLUMN     "consent_at" TIMESTAMP(3),
ADD COLUMN     "consent_version" INTEGER,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'fictional',
ADD COLUMN     "notes" TEXT;

-- CreateTable
CREATE TABLE "avatar_photos" (
    "id" UUID NOT NULL,
    "avatar_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "storage_key" TEXT NOT NULL,
    "thumb_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "avatar_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "avatar_photos_avatar_id_position_idx" ON "avatar_photos"("avatar_id", "position");

-- AddForeignKey
ALTER TABLE "avatar_photos" ADD CONSTRAINT "avatar_photos_avatar_id_fkey" FOREIGN KEY ("avatar_id") REFERENCES "avatars"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One self avatar per user (deleted ones don't count).
CREATE UNIQUE INDEX "avatars_one_self_per_user" ON "avatars" ("user_id") WHERE "kind" = 'self' AND "deleted_at" IS NULL;
