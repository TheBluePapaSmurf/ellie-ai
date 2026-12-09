-- Every AI call is priced from its real tokens (user decision 2026-12-09): a fixed price per image
-- (`costPerImageUsd`) is gone. Each model row gets `params.costs`: official USD per 1M tokens for
-- direct and batch calls, plus a typical call (the estimate for a call without token counts and
-- without recent history). Measured 2026-12-09 for Flare at 1K with product looks: ≈ 1,100 input +
-- 250 output tokens. Rows that already have costs (an admin's edit) keep them.
UPDATE ai_models SET
  params = jsonb_set(params::jsonb, '{costs}', '{"direct": {"textInput": 5, "imageInput": 8, "audioInput": 0, "output": 30}, "batch": {"textInput": 2.5, "imageInput": 4, "audioInput": 0, "output": 15}, "typical": {"inputTokens": 1100, "outputTokens": 250}}'::jsonb),
  updated_at = now()
WHERE key IN ('openai-gpt-image-2-5-flare', 'openai-gpt-image-2') AND NOT (params::jsonb ? 'costs');

UPDATE ai_models SET
  params = jsonb_set(params::jsonb, '{costs}', '{"direct": {"textInput": 0.1, "imageInput": 0.1, "audioInput": 0, "output": 0.5}, "batch": null, "typical": {"inputTokens": 3000, "outputTokens": 800}}'::jsonb),
  updated_at = now()
WHERE key = 'openai-text-luna' AND NOT (params::jsonb ? 'costs');

-- The old fixed prices (and an unreleased first try at token prices) leave every row.
UPDATE ai_models SET params = (params::jsonb - 'costPerImageUsd' - 'tokenPricesUsd'), updated_at = now()
WHERE params::jsonb ?| ARRAY['costPerImageUsd', 'tokenPricesUsd'];

-- Voice prompts become a registry row too, so their calls are priced like every other call.
INSERT INTO "ai_models" (
  "id", "key", "provider", "provider_model_id", "display_name", "description", "capabilities", "aspect_ratios",
  "max_reference_images", "reference_roles", "quality_options", "rate_limit_rpm", "max_concurrency", "timeout_ms",
  "params", "enabled", "sort_order", "created_at", "updated_at"
) VALUES (
  gen_random_uuid(), 'openai-transcribe-mini', 'openai', 'gpt-4o-mini-transcribe', 'GPT-4o mini Transcribe (voice)',
  'Turns voice prompts into text.',
  ARRAY['transcription'], ARRAY[]::text[], 0, ARRAY[]::text[], '[]'::jsonb, 60, 8, 60000,
  '{"costs": {"direct": {"textInput": 1.25, "imageInput": 0, "audioInput": 3, "output": 5}, "batch": null, "typical": {"inputTokens": 600, "outputTokens": 120}}}'::jsonb,
  true, 110, now(), now()
)
ON CONFLICT ("key") DO NOTHING;
