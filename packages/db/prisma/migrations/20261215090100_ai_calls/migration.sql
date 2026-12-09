-- Every AI call the provider billed (or may have billed): images, text and voice, with its tokens
-- and its cost priced from the model's token rates (ai-usage module).
CREATE TABLE "ai_calls" (
    "id" UUID NOT NULL,
    "user_id" TEXT,
    "kind" TEXT NOT NULL,
    "model_key" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "delivery" TEXT NOT NULL DEFAULT 'direct',
    "item_id" UUID,
    "attempt_id" UUID,
    "aspect_ratio" TEXT,
    "quality" TEXT,
    "reference_count" INTEGER,
    "input_tokens" INTEGER,
    "input_text_tokens" INTEGER,
    "input_image_tokens" INTEGER,
    "input_audio_tokens" INTEGER,
    "output_tokens" INTEGER,
    "cost_micro_usd" INTEGER NOT NULL,
    "cost_micro_eur" INTEGER NOT NULL,
    "fx_rate" DOUBLE PRECISION NOT NULL,
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_calls_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_calls_cost_check" CHECK ("cost_micro_usd" >= 0 AND "cost_micro_eur" >= 0)
);

CREATE UNIQUE INDEX "ai_calls_attempt_id_key" ON "ai_calls"("attempt_id");
CREATE INDEX "ai_calls_user_id_created_at_idx" ON "ai_calls"("user_id", "created_at");
CREATE INDEX "ai_calls_item_id_idx" ON "ai_calls"("item_id");
CREATE INDEX "ai_calls_model_key_kind_created_at_idx" ON "ai_calls"("model_key", "kind", "created_at");
