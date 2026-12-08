-- GPT Image models: generate at ≈ 1K (about one megapixel) instead of ≈ 2K. Output tokens grow with the
-- pixel count and a TikTok post doesn't need more; Gemini already uses imageSize 1K for 'standard'.
-- Only rows still on the old seed sizes are changed: an admin's own edit is kept.
UPDATE ai_models SET
  params = jsonb_set(
    params::jsonb,
    '{sizes}',
    '{"9:16": "720x1280", "3:4": "864x1152", "1:1": "1024x1024", "16:9": "1280x720"}'::jsonb
  ),
  updated_at = now()
WHERE key IN ('openai-gpt-image-2-5-flare', 'openai-gpt-image-2')
  AND params::jsonb -> 'sizes' = '{"9:16": "1152x2048", "3:4": "1536x2048", "1:1": "1024x1024", "16:9": "2048x1152"}'::jsonb;
