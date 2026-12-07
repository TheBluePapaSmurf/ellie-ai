-- Who starts the drop: the worker at run_hour, or the Chrome extension after its showcase check.
ALTER TABLE "daily_schedules" ADD COLUMN "start_by" TEXT NOT NULL DEFAULT 'hour';
