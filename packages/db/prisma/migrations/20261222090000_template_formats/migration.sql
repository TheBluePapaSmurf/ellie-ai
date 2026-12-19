-- My templates: carousels (a prompt per slide) and the post's caption + hashtags.
ALTER TABLE "custom_templates" ADD COLUMN "format" TEXT NOT NULL DEFAULT 'image',
ADD COLUMN "slides" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "copy" JSONB NOT NULL DEFAULT '{"mode": "product", "caption": "", "hashtags": []}';
