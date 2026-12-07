-- Gemini 3 Pro Image: official price $2 / 1M input and $120 / 1M image-output tokens; measured ≈ 910 input +
-- 1,456 output tokens per image → ≈ $0.1765 (was estimated at $0.175). Gemini 3.1 Flash Image ($0.50 / $60 per 1M,
-- ≈ 940 + 1,492 tokens → $0.090) already matches its value. See docs/research/credit-pricing.md.
-- Only rows still on the old seed value are changed: an admin's own edit is kept.
UPDATE ai_models SET
  params = jsonb_set(params::jsonb, '{costPerImageUsd}', '0.177'),
  updated_at = now()
WHERE key = 'google-gemini-3-pro-image'
  AND (params::jsonb ->> 'costPerImageUsd')::numeric = 0.175;
