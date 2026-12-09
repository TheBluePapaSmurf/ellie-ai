-- Gemini is no longer used for any image or text generation (too expensive; user decision 2026-12-09).
-- The rows stay (disabled) because old jobs, media and usage charges still name them; the adapters are gone.
UPDATE "ai_models" SET "enabled" = false, "badge" = NULL, "updated_at" = now()
WHERE "provider" = 'google';

-- The text model (carousel plans, captions, chats, product names and looks, brand style, slide focus)
-- is an OpenAI model now. Fresh databases get it from the seed.
INSERT INTO "ai_models" (
  "id", "key", "provider", "provider_model_id", "display_name", "description", "capabilities", "aspect_ratios",
  "max_reference_images", "reference_roles", "quality_options", "rate_limit_rpm", "max_concurrency", "timeout_ms",
  "params", "enabled", "sort_order", "created_at", "updated_at"
) VALUES (
  gen_random_uuid(), 'openai-text-luna', 'openai', 'gpt-6-luna', 'GPT-6 Luna (planning)',
  'Writes carousel plans, captions, chats and product names; reads product photos.',
  ARRAY['text'], ARRAY[]::text[], 4, ARRAY['PRODUCT_REFERENCE'], '[]'::jsonb, 60, 8, 60000,
  '{}'::jsonb, true, 100, now(), now()
)
ON CONFLICT ("key") DO NOTHING;

-- Saved choices that pointed at a Gemini image model move to the default OpenAI image model
-- (it accepts the avatar identity reference too).
UPDATE "daily_schedules" SET "model_key" = 'openai-gpt-image-2-5-flare', "updated_at" = now()
WHERE "model_key" IN (SELECT "key" FROM "ai_models" WHERE "provider" = 'google');

UPDATE "avatars" SET "model_key" = 'openai-gpt-image-2-5-flare', "updated_at" = now()
WHERE "model_key" IN (SELECT "key" FROM "ai_models" WHERE "provider" = 'google');
