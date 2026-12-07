-- Daily Drops: the WhatsApp Status photo became a WhatsApp chat (template whatsapp-chat).
UPDATE "daily_schedules" SET "templates" = array_replace("templates", 'whatsapp-status', 'whatsapp-chat') WHERE 'whatsapp-status' = ANY("templates");
