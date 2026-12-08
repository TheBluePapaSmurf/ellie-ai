-- GPT Image 2.5 Flare: cost price $0.038 per image, from the OpenAI dashboard for 2026-12-07 ($2.80 for
-- 40,889 image-output + 222,983 input tokens ≈ 74 images; $30 / ≈ $7 per 1M). Was $0.034.
-- Only rows still on the old value are changed: an admin's own edit is kept.
UPDATE ai_models SET
  params = jsonb_set(params::jsonb, '{costPerImageUsd}', '0.038'),
  updated_at = now()
WHERE key = 'openai-gpt-image-2-5-flare'
  AND (params::jsonb ->> 'costPerImageUsd')::numeric = 0.034;
