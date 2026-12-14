-- Daily Drops delivery: batch ("Economy", the provider's batch prices, about half) or direct ("Fast").
-- Existing schedules move to batch too (user decision 2026-12-14): a drop is scheduled for the next day.
ALTER TABLE "daily_schedules" ADD COLUMN "delivery" TEXT NOT NULL DEFAULT 'batch';
