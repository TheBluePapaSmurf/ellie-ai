-- Daily Drops with the user's own templates (and their products).
ALTER TABLE "daily_schedules" ADD COLUMN "template_source" TEXT NOT NULL DEFAULT 'standard',
ADD COLUMN "custom_templates" TEXT[] DEFAULT ARRAY[]::TEXT[];
