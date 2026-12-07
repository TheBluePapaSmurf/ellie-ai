-- Daily Drops paint their text in the image: a per-post headline, written before the job starts.
ALTER TABLE "daily_entries" ADD COLUMN "headline" TEXT;
