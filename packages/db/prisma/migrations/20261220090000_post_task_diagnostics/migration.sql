-- What the extension saw when it saved a post: its own version (null = an extension from before
-- 0.6.1) and the text in TikTok's description field right before the final click. For finding out
-- why a post sometimes ends up without description in TikTok.
ALTER TABLE "tiktok_post_tasks" ADD COLUMN "extension_version" TEXT;
ALTER TABLE "tiktok_post_tasks" ADD COLUMN "description_seen" TEXT;
