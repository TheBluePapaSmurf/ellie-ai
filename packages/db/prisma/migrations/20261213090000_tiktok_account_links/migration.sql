-- The TikTok account an Ellie user schedules for (confirmed once in the Chrome extension). The
-- extension refuses to schedule when TikTok Studio is logged in to another account.
CREATE TABLE "tiktok_account_links" (
    "user_id" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "display_name" TEXT,
    "confirmed_at" TIMESTAMP(3) NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tiktok_account_links_pkey" PRIMARY KEY ("user_id")
);
