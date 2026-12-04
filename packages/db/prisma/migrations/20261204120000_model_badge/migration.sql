-- Studio highlight label per model ("Best results"). Seeds never overwrite existing rows, so the
-- two recommended models get their label here; fresh databases get it from the seed.
ALTER TABLE "ai_models" ADD COLUMN "badge" TEXT;

UPDATE "ai_models" SET "badge" = 'best-results', "updated_at" = now()
WHERE "key" IN ('openai-gpt-image-2-5-flare', 'google-gemini-3-1-flash-image');
