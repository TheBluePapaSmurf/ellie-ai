-- The Chrome extension adds a royalty-free sound to each post it schedules or saves as a draft in
-- TikTok Studio, and reports which one (or why none). Nullable: existing tasks have no sound info.
ALTER TABLE "tiktok_post_tasks" ADD COLUMN "music" TEXT;
ALTER TABLE "tiktok_post_tasks" ADD COLUMN "music_problem" TEXT;
