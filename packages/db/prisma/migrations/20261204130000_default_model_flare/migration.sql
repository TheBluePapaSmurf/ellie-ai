-- GPT Image 2.5 Flare becomes the default model in the Studio (the picker preselects the lowest
-- sort_order). Seeds never overwrite existing rows, so existing databases are updated here.
UPDATE "ai_models" SET "sort_order" = 5, "updated_at" = now() WHERE "key" = 'openai-gpt-image-2-5-flare';
