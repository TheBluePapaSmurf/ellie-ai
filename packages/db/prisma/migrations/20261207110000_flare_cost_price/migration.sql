-- GPT Image 2.5 Flare: measured cost price ≈ $0.033 per image (≈ 3,000 input + 556 image-output tokens at
-- $5–8 / $30 per 1M; confirmed by a real batch of 270 images ≈ $4.50). The old estimate was $0.05.
-- Only rows still on the old seed value are changed: an admin's own edit is kept.
UPDATE ai_models SET
  params = jsonb_set(params::jsonb, '{costPerImageUsd}', '0.034'),
  updated_at = now()
WHERE key = 'openai-gpt-image-2-5-flare'
  AND (params::jsonb ->> 'costPerImageUsd')::numeric = 0.05;
