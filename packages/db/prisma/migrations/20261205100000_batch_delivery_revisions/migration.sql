-- Batch delivery (bulk/carousel at half price through the providers' batch APIs) and
-- revisions ("Adjust"/"Regenerate" a finished image, 3 free per original image).
ALTER TABLE "generation_jobs" ADD COLUMN "delivery" TEXT NOT NULL DEFAULT 'direct';

ALTER TABLE "generation_items"
  ADD COLUMN "delivery" TEXT NOT NULL DEFAULT 'direct',
  ADD COLUMN "batch_submitted_at" TIMESTAMP(3),
  ADD COLUMN "revision_of_item_id" UUID,
  ADD COLUMN "revision_root_id" UUID,
  ADD COLUMN "revision_mode" TEXT,
  ADD COLUMN "revision_note" TEXT;

CREATE INDEX "generation_items_revision_root_id_idx" ON "generation_items"("revision_root_id");
