-- Commercial events per own template (Daily Drops uses it only in the days before one).
ALTER TABLE "custom_templates" ADD COLUMN "events" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "custom_templates" ADD COLUMN "event_lead_days" INTEGER;
